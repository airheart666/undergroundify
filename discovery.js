// discovery.js — Undergroundify core discovery algorithm

const POPULARITY_WINDOWS = {
    1: { min: 40, max: 65 }, // Surface    — artists on the cusp of recognition
    2: { min: 28, max: 52 }, // Indie      — solidly niche, small real audiences
    3: { min: 18, max: 40 }, // Underground — true underground, genre scene regulars
    4: { min: 8,  max: 28 }, // Deep Cut   — barely charted, highly regional or niche
    5: { min: 0,  max: 18 }, // Hidden     — almost no mainstream presence
};

const THRESHOLD_LABELS = {
    1: 'Surface',
    2: 'Indie',
    3: 'Underground',
    4: 'Deep Cut',
    5: 'Hidden',
};

const PLAYLIST_BASE_NAME = 'Undergroundify';
const PLAYLIST_ID_KEY = 'undergroundify_playlist_id';

// ─── Main Entry Point ────────────────────────────────────────────────────────

async function discoverUnderground(token, { threshold = 3, timeRange = 'medium_term', playlistMode = 'create' } = {}) {
    // Step 1: Sample user taste
    showStatus('Sampling your taste...');
    const [topArtists, topTracks] = await Promise.all([
        fetchTopArtists(token, 50, timeRange),
        fetchTopTracks(token, 50, timeRange),
    ]);

    // Step 2: Derive top 5 genres
    const genres = await deriveTopGenres(token, topArtists, topTracks);
    const top5Genres = genres.slice(0, 5);

    if (top5Genres.length === 0) {
        throw new Error('Could not determine your top genres. Try listening to more music on Spotify first.');
    }

    // Step 3: Build exclusion set (artists the user already knows)
    showStatus('Building exclusion list...');
    const exclusionSet = await buildExclusionSet(token, topArtists);

    // Step 4: Distribute 15 slots across top 5 genres, weighted by genre frequency
    const slotMap = distributeSlots(top5Genres, 15);

    // Step 5: Validate user genres against Spotify's allowed seed list,
    //         then find underground artists per genre.
    showStatus('Searching for underground artists...');
    const window = POPULARITY_WINDOWS[threshold];
    const validSeeds = await fetchValidGenreSeeds(token);
    const artistsByGenre = await findUndergroundArtists(token, top5Genres, slotMap, exclusionSet, window, validSeeds, topArtists);

    // Step 6: Fetch #1 top track per artist, grouped by genre
    showStatus('Fetching top tracks...');
    const tracks = await fetchTopTrackPerArtist(token, artistsByGenre, window.max);

    if (tracks.length === 0) {
        throw new Error('No underground tracks found. Try adjusting your threshold or time range.');
    }

    // Step 7: Save or update playlist
    showStatus('Saving playlist...');
    const playlistId = await saveUndergroundPlaylist(token, tracks, playlistMode);

    showStatus(`Done! Added ${tracks.length} tracks to your Undergroundify playlist.`);
    return { tracks, playlistId, genres: top5Genres };
}

// ─── Genre Derivation ────────────────────────────────────────────────────────

async function deriveTopGenres(token, topArtists, topTracks) {
    // Top artists already carry genre arrays. Supplement with artists from top tracks
    // that aren't already in the top artists list.
    const knownIds = new Set(topArtists.map(a => a.id));
    const extraIds = [];

    for (const t of topTracks) {
        if (!t.artists) continue;
        for (const a of t.artists) {
            if (!knownIds.has(a.id)) {
                extraIds.push(a.id);
                knownIds.add(a.id);
            }
        }
    }

    const allArtists = [...topArtists];

    // Batch-fetch the extra artist objects (needed for their genre arrays)
    for (let i = 0; i < extraIds.length; i += 50) {
        const chunk = extraIds.slice(i, i + 50);
        const res = await fetch(`https://api.spotify.com/v1/artists?ids=${chunk.join(',')}`, {
            headers: { Authorization: 'Bearer ' + token }
        });
        if (res.ok) {
            const data = await res.json();
            if (data.artists) allArtists.push(...data.artists.filter(Boolean));
        }
    }

    // Count genre occurrences across all artists
    const counts = new Map();
    for (const artist of allArtists) {
        if (!artist || !artist.genres) continue;
        for (const g of artist.genres) {
            const key = g.toLowerCase();
            counts.set(key, (counts.get(key) || 0) + 1);
        }
    }

    return Array.from(counts.entries())
        .map(([genre, count]) => ({ genre, count }))
        .sort((a, b) => b.count - a.count);
}

// ─── Exclusion Set ───────────────────────────────────────────────────────────

async function buildExclusionSet(token, topArtists) {
    const ids = new Set(topArtists.map(a => a.id));

    // Paginate through followed artists (cursor-based)
    let url = 'https://api.spotify.com/v1/me/following?type=artist&limit=50';
    while (url) {
        const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
        if (!res.ok) break;
        const data = await res.json();
        if (!data.artists) break;
        data.artists.items.forEach(a => ids.add(a.id));
        url = data.artists.next;
    }

    return ids;
}

// ─── Slot Distribution ───────────────────────────────────────────────────────

function distributeSlots(genres, total) {
    const totalCount = genres.reduce((sum, g) => sum + g.count, 0);
    const slots = {};
    let assigned = 0;

    for (const g of genres) {
        const raw = Math.round((g.count / totalCount) * total);
        slots[g.genre] = Math.max(1, Math.min(5, raw));
        assigned += slots[g.genre];
    }

    // Correct rounding drift: add to least-full genres, remove from most-full
    const list = [...genres];
    while (assigned < total) {
        for (const g of list) {
            if (assigned >= total) break;
            if (slots[g.genre] < 5) { slots[g.genre]++; assigned++; }
        }
    }
    while (assigned > total) {
        for (const g of [...list].reverse()) {
            if (assigned <= total) break;
            if (slots[g.genre] > 1) { slots[g.genre]--; assigned--; }
        }
    }

    return slots;
}

// ─── Genre Seed Validation ───────────────────────────────────────────────────

async function fetchValidGenreSeeds(token) {
    const res = await fetch(
        'https://api.spotify.com/v1/recommendations/available-genre-seeds',
        { headers: { Authorization: 'Bearer ' + token } }
    );
    if (!res.ok) return null; // null = skip validation, try genres as-is
    const data = await res.json();
    return new Set(data.genres || []);
}

// Maps a user genre string to the closest valid Spotify seed genre.
// Strategy: normalize spaces→hyphens, then try progressively shorter substrings.
// e.g. "modern rock" → "modern-rock" (not valid) → "rock" (valid) ✓
//      "indie pop"   → "indie-pop" (valid) ✓
function mapToValidSeed(genre, validSeeds) {
    if (!validSeeds) return genre; // no seed list available, pass through

    const normalized = genre.toLowerCase().replace(/\s+/g, '-');
    if (validSeeds.has(normalized)) return normalized;

    // Try stripping words from the left (e.g. "modern-rock" → "rock")
    const parts = normalized.split('-');
    for (let i = 1; i < parts.length; i++) {
        const shorter = parts.slice(i).join('-');
        if (validSeeds.has(shorter)) return shorter;
    }

    // Try stripping words from the right (e.g. "indie-pop-emo" → "indie-pop" → "indie")
    for (let i = parts.length - 1; i >= 1; i--) {
        const shorter = parts.slice(0, i).join('-');
        if (validSeeds.has(shorter)) return shorter;
    }

    return null; // no mapping found
}

// ─── Artist Discovery ────────────────────────────────────────────────────────

async function findUndergroundArtists(token, genres, slotMap, exclusionSet, window, validSeeds, topArtists) {
    const artistsByGenre = {};
    const usedSeeds = new Set(); // prevent duplicate seed calls

    for (const { genre } of genres) {
        const needed = slotMap[genre] || 0;
        if (needed === 0) continue;

        const seed = mapToValidSeed(genre, validSeeds);

        let candidates = [];

        if (seed && !usedSeeds.has(seed)) {
            usedSeeds.add(seed);
            candidates = await getArtistCandidatesFromGenre(token, seed, window, exclusionSet);

            // If short, retry with ±10 expanded window
            if (candidates.length < needed) {
                const expanded = {
                    min: Math.max(0, window.min - 10),
                    max: Math.min(100, window.max + 10),
                };
                const existingIds = new Set(candidates.map(a => a.id));
                const more = await getArtistCandidatesFromGenre(token, seed, expanded, exclusionSet);
                candidates = [...candidates, ...more.filter(a => !existingIds.has(a.id))];
            }
        }

        // If genre seed produced nothing, fall back to artist seeds for this slot
        if (candidates.length < needed) {
            const artistSeedIds = topArtists.slice(0, 5).map(a => a.id).join(',');
            const existingIds = new Set(candidates.map(a => a.id));
            const more = await getArtistCandidatesFromArtists(token, artistSeedIds, window, exclusionSet);
            candidates = [...candidates, ...more.filter(a => !existingIds.has(a.id))];
        }

        shuffle(candidates);
        artistsByGenre[genre] = candidates.slice(0, needed);
    }

    return artistsByGenre;
}

// Recommendations seeded by a single genre string
async function getArtistCandidatesFromGenre(token, seedGenre, window, exclusionSet) {
    const params = new URLSearchParams({
        seed_genres: seedGenre,
        min_popularity: window.min,
        max_popularity: window.max,
        limit: 100,
    });
    return fetchRecommendationArtists(token, params, exclusionSet);
}

// Recommendations seeded by artist IDs (fallback when no genre seed matches)
async function getArtistCandidatesFromArtists(token, seedArtistIds, window, exclusionSet) {
    const params = new URLSearchParams({
        seed_artists: seedArtistIds,
        min_popularity: window.min,
        max_popularity: window.max,
        limit: 100,
    });
    return fetchRecommendationArtists(token, params, exclusionSet);
}

// Shared: call /v1/recommendations, extract unique primary artists not in exclusion set
async function fetchRecommendationArtists(token, params, exclusionSet) {
    const res = await fetch(
        `https://api.spotify.com/v1/recommendations?${params}`,
        { headers: { Authorization: 'Bearer ' + token } }
    );
    if (!res.ok) return [];

    const data = await res.json();
    const tracks = data.tracks || [];

    const seen = new Set();
    const candidates = [];
    for (const track of tracks) {
        const artist = track.artists[0];
        if (artist && !seen.has(artist.id) && !exclusionSet.has(artist.id)) {
            seen.add(artist.id);
            candidates.push(artist);
        }
    }
    return candidates;
}

// ─── Track Fetching ──────────────────────────────────────────────────────────

async function fetchTopTrackPerArtist(token, artistsByGenre, thresholdMax) {
    const tracks = [];
    const seenArtistIds = new Set();

    // Iterate in genre order to preserve grouping
    for (const [genre, artists] of Object.entries(artistsByGenre)) {
        for (const artist of artists) {
            if (seenArtistIds.has(artist.id)) continue;
            seenArtistIds.add(artist.id);

            const res = await fetch(
                `https://api.spotify.com/v1/artists/${encodeURIComponent(artist.id)}/top-tracks?market=from_token`,
                { headers: { Authorization: 'Bearer ' + token } }
            );
            if (!res.ok) continue;

            const data = await res.json();
            const artistTracks = data.tracks || [];
            if (artistTracks.length === 0) continue;

            // Prefer tracks[0]; if it went viral (popularity well above threshold), try tracks[1]
            let chosen = artistTracks[0];
            if (chosen.popularity > thresholdMax + 20 && artistTracks[1]) {
                chosen = artistTracks[1];
            }

            tracks.push({ track: chosen, genre, artist });
        }
    }

    return tracks;
}

// ─── Playlist Save/Update ────────────────────────────────────────────────────

async function saveUndergroundPlaylist(token, tracks, playlistMode) {
    const uris = tracks.map(t => t.track.uri);
    const existingId = await findExistingPlaylist(token);

    if (playlistMode === 'update' && existingId) {
        await replacePlaylistTracks(token, existingId, uris);
        return existingId;
    }

    // Create a new playlist
    const user = await fetchCurrentUser(token);
    const now = new Date();
    const monthYear = now.toLocaleString('en-US', { month: 'short', year: 'numeric' });

    // If a base playlist already exists, stamp the new one with a date
    const name = existingId
        ? `${PLAYLIST_BASE_NAME} – ${monthYear}`
        : PLAYLIST_BASE_NAME;

    const playlist = await createPlaylist(
        token, user.id, name,
        'Underground discoveries generated by Undergroundify'
    );
    await addTracksToPlaylist(token, playlist.id, uris);

    // Only store the ID for the canonical base playlist
    if (!existingId) {
        localStorage.setItem(PLAYLIST_ID_KEY, playlist.id);
    }

    return playlist.id;
}

// ─── Existing Playlist Detection ─────────────────────────────────────────────

async function findExistingPlaylist(token) {
    // 1. Check localStorage (fastest, survives across sessions)
    const storedId = localStorage.getItem(PLAYLIST_ID_KEY);
    if (storedId) {
        const res = await fetch(
            `https://api.spotify.com/v1/playlists/${storedId}?fields=id,name`,
            { headers: { Authorization: 'Bearer ' + token } }
        );
        if (res.ok) return storedId;
        // Stored ID no longer valid (playlist deleted)
        localStorage.removeItem(PLAYLIST_ID_KEY);
    }

    // 2. Fall back to scanning user playlists by name
    const playlists = await loadPlaylists(token);
    const match = playlists.find(p => p.name === PLAYLIST_BASE_NAME);
    if (match) {
        localStorage.setItem(PLAYLIST_ID_KEY, match.id);
        return match.id;
    }

    return null;
}

// Called after login — shows update toggle only if a playlist already exists
async function initUndergroundifyUI(token) {
    const existingId = await findExistingPlaylist(token);
    const toggleContainer = document.getElementById('update-toggle-container');
    if (toggleContainer) {
        toggleContainer.style.display = existingId ? '' : 'none';
    }
}

// ─── Utility ─────────────────────────────────────────────────────────────────

function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
}
