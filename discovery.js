// discovery.js — Undergroundify core discovery algorithm

// startOffset: empirically calibrated from live API testing.
// Spotify's search personalises results by user region at low offsets.
// Bias drops sharply at offset 400+ for most genres. Popularity also
// decreases with offset, so each level targets a different depth to land
// in the right popularity zone AND skip the regionally-biased front pages.
// A random jitter (0–99) is added per run for freshness between runs.
const POPULARITY_WINDOWS = {
    1: { min: 40, max: 65, startOffset:   0 }, // Surface    — early pages, higher popularity
    2: { min: 28, max: 52, startOffset: 150 }, // Indie      — mid-early, skip top bias
    3: { min: 18, max: 40, startOffset: 300 }, // Underground — past bias zone, right pop range
    4: { min: 8,  max: 28, startOffset: 500 }, // Deep Cut   — deep pages, low popularity
    5: { min: 0,  max: 18, startOffset: 750 }, // Hidden     — very deep, near-zero popularity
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

async function discoverUnderground(token, {
    threshold    = 3,
    timeRange    = 'medium_term',
    playlistMode = 'create',
    seedGenres   = [],   // explicit genre strings selected by user
    seedArtists  = [],   // explicit artist objects selected by user
} = {}) {
    // Step 1: Sample user taste
    showStatus('Sampling your taste...');
    const [topArtists, topTracks] = await Promise.all([
        fetchTopArtists(token, 50, timeRange),
        fetchTopTracks(token, 50, timeRange),
    ]);

    // Step 2: Derive ALL genres from listening history (needed for relevance filtering
    //         even when manual seeds are provided).
    const allGenres = await deriveTopGenres(token, topArtists, topTracks);
    const userGenreSet = new Set(allGenres.map(g => g.genre));

    // Step 3: Determine which genres to search.
    //   Priority: explicit genre seeds > genres derived from seed artists > auto top 5
    let genresToSearch;
    if (seedGenres.length > 0) {
        genresToSearch = seedGenres.map(g => ({ genre: g, count: 1 }));
    } else if (seedArtists.length > 0) {
        genresToSearch = deriveGenresFromArtists(seedArtists).slice(0, 5);
        if (genresToSearch.length === 0) genresToSearch = allGenres.slice(0, 5); // fallback
    } else {
        genresToSearch = allGenres.slice(0, 5);
    }

    if (genresToSearch.length === 0) {
        throw new Error('Could not determine genres to search. Try selecting seeds or listening to more music on Spotify.');
    }

    // Step 4: Build exclusion set (artists the user already knows).
    //         Seed artists are excluded too — we know them by definition.
    showStatus('Building exclusion list...');
    const exclusionSet = await buildExclusionSet(token, topArtists);
    seedArtists.forEach(a => exclusionSet.add(a.id));

    // Step 5: Distribute 15 slots across genres, weighted by frequency.
    const slotMap = distributeSlots(genresToSearch, 15);

    // Step 6: Search for underground artists per genre.
    showStatus('Searching for underground artists...');
    const window = POPULARITY_WINDOWS[threshold];
    const artistsByGenre = await findUndergroundArtists(token, genresToSearch, slotMap, exclusionSet, window, userGenreSet);

    // Step 7: Fetch #1 top track per artist, grouped by genre
    showStatus('Fetching top tracks...');
    const tracks = await fetchTopTrackPerArtist(token, artistsByGenre, window.max);

    if (tracks.length === 0) {
        throw new Error('No underground tracks found. Try adjusting your threshold, time range, or seeds.');
    }

    // Step 8: Save or update playlist
    showStatus('Saving playlist...');
    const playlistId = await saveUndergroundPlaylist(token, tracks, playlistMode);

    showStatus(`Done! Added ${tracks.length} tracks to your Undergroundify playlist.`);
    return { tracks, playlistId, genres: genresToSearch };
}

// Derive genre frequency counts from a specific set of artist objects.
// Used when the user selects artist seeds — their genres become the search pool.
function deriveGenresFromArtists(artists) {
    const counts = new Map();
    for (const artist of artists) {
        for (const g of artist.genres || []) {
            counts.set(g, (counts.get(g) || 0) + 1);
        }
    }
    return Array.from(counts.entries())
        .map(([genre, count]) => ({ genre, count }))
        .sort((a, b) => b.count - a.count);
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

// ─── Artist Discovery ────────────────────────────────────────────────────────
// Strategy: keyword artist search + manual popularity filtering.
// Spotify's /v1/recommendations and /v1/artists/{id}/related-artists are both
// deprecated (404 as of late 2024). The search API is the only reliable path.
// Searching genre names as keywords at varied offsets surfaces progressively
// less popular artists, which we then filter to the target popularity window.

// Pages to fetch per genre search (50 artists each = 300 total per genre).
// Testing showed 23–167 window-matching candidates across our user's top genres,
// well above the 1–5 slots needed per genre.
const SEARCH_PAGES = 6;

async function findUndergroundArtists(token, genres, slotMap, exclusionSet, window, userGenreSet) {
    const artistsByGenre = {};
    // Shared across all genres — prevents the same artist appearing in two genre groups.
    const selectedIds = new Set();

    for (const { genre } of genres) {
        const needed = slotMap[genre] || 0;
        if (needed === 0) continue;

        let candidates = await searchArtistsByGenre(token, genre, window, exclusionSet, userGenreSet, selectedIds);

        // If short, retry with ±10 expanded popularity window.
        // Preserve startOffset so the retry searches the same depth.
        if (candidates.length < needed) {
            const expanded = {
                min: Math.max(0, window.min - 10),
                max: Math.min(100, window.max + 10),
                startOffset: window.startOffset,
            };
            const existingIds = new Set(candidates.map(a => a.id));
            const more = await searchArtistsByGenre(token, genre, expanded, exclusionSet, userGenreSet, selectedIds);
            candidates = [...candidates, ...more.filter(a => !existingIds.has(a.id))];
        }

        shuffle(candidates);
        const chosen = candidates.slice(0, needed);
        chosen.forEach(a => selectedIds.add(a.id));
        artistsByGenre[genre] = chosen;
    }

    return artistsByGenre;
}

// Search for artists using the genre name as a keyword query, fetch SEARCH_PAGES
// pages of 50 results, then filter by:
//   - popularity window
//   - not in exclusion set (user's known artists)
//   - not already selected for another genre slot (selectedIds)
//   - at least one of their Spotify genre tags appears in the user's genre vocabulary
//     (userGenreSet). This suppresses regional search bias — e.g. a Brazilian user
//     sees Brazilian artists ranked higher, but if their genre tags don't match the
//     user's actual taste graph, they're excluded.
// Starting offset is calibrated per threshold level (POPULARITY_WINDOWS.startOffset)
// and jittered ±50 each run so repeated runs surface different artists.
async function searchArtistsByGenre(token, genre, window, exclusionSet, userGenreSet, selectedIds) {
    const query = encodeURIComponent(genre);
    const seen = new Set();
    const candidates = [];

    const jitter = Math.floor(Math.random() * 100);
    const baseOffset = (window.startOffset ?? 0) + jitter;

    for (let page = 0; page < SEARCH_PAGES; page++) {
        const offset = baseOffset + (page * 50);
        const res = await fetch(
            `https://api.spotify.com/v1/search?q=${query}&type=artist&limit=50&offset=${offset}`,
            { headers: { Authorization: 'Bearer ' + token } }
        );
        if (!res.ok) break;

        const data = await res.json();
        const artists = data.artists?.items || [];
        if (artists.length === 0) break;

        for (const artist of artists) {
            if (!artist || seen.has(artist.id)) continue;
            seen.add(artist.id);

            if (
                artist.popularity >= window.min &&
                artist.popularity <= window.max &&
                !exclusionSet.has(artist.id) &&
                !selectedIds.has(artist.id) &&
                artistMatchesUserGenres(artist, userGenreSet)
            ) {
                candidates.push(artist);
            }
        }
    }

    return candidates;
}

// Returns true if the artist has at least one Spotify genre tag that exists
// in the user's genre vocabulary. Artists with no genre tags are excluded —
// without tags we can't verify relevance, and untagged artists are often
// too obscure or miscategorised to be a useful recommendation.
function artistMatchesUserGenres(artist, userGenreSet) {
    const tags = artist.genres || [];
    if (tags.length === 0) return false;
    return tags.some(tag => userGenreSet.has(tag));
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
