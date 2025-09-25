// genres.js — derive top genres by analyzing user's top tracks and top artists

document.getElementById('show-genres-button').addEventListener('click', async () => {
    const token = localStorage.getItem('spotify_access_token');
    if (!token) { showStatus('You must be logged in to view genres', true); return; }

    showStatus('Calculating your top genres...');
    try {
        const genres = await getTopGenres(token, { trackLimit: 50, artistLimit: 50 });
        renderTopGenres(genres.slice(0, 10));
        showStatus('Top genres loaded.');
    } catch (e) {
        console.error(e);
        showStatus('Failed to load genres: ' + e.message, true);
    }
});

// Get top genres by combining genres from top tracks and top artists
// Approach:
// 1. Fetch user's top tracks (gives track artists)
// 2. Fetch user's top artists
// 3. Collect unique artist IDs from both sources, fetch artist objects (batching up to 50)
// 4. Aggregate genres, count occurrences, and return sorted array of { genre, count }

async function getTopGenres(accessToken, opts = {}) {
    const trackLimit = opts.trackLimit || 50;
    const artistLimit = opts.artistLimit || 50;

    // Fetch top tracks and top artists in parallel
    const [topTracks, topArtists] = await Promise.all([
        fetchTopTracks(accessToken, trackLimit),
        fetchTopArtists(accessToken, artistLimit)
    ]);

    // Collect artist ids from tracks
    const artistIds = new Set();
    for (const t of topTracks) {
        if (t && t.artists) {
            for (const a of t.artists) artistIds.add(a.id);
        }
    }
    for (const a of topArtists) {
        if (a && a.id) artistIds.add(a.id);
    }

    const ids = Array.from(artistIds);
    const allArtists = [];
    // Spotify artists endpoint accepts up to 50 ids per request
    for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50);
        const res = await fetch(`https://api.spotify.com/v1/artists?ids=${chunk.join(',')}`, {
            headers: { Authorization: 'Bearer ' + accessToken }
        });
        if (!res.ok) {
            const txt = await res.text();
            throw new Error('Failed to fetch artist data: ' + txt);
        }
        const data = await res.json();
        if (data.artists) allArtists.push(...data.artists);
    }

    // Aggregate genres
    const counts = new Map();
    for (const artist of allArtists) {
        if (!artist || !artist.genres) continue;
        for (const g of artist.genres) {
            const key = g.toLowerCase();
            counts.set(key, (counts.get(key) || 0) + 1);
        }
    }

    // Convert to array and sort by count desc
    const arr = Array.from(counts.entries()).map(([genre, count]) => ({ genre, count }));
    arr.sort((a, b) => b.count - a.count);
    return arr;
}

async function fetchTopTracks(accessToken, limit = 50, time_range = 'medium_term') {
    const url = `https://api.spotify.com/v1/me/top/tracks?limit=${limit}&time_range=${time_range}`;
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + accessToken } });
    if (!res.ok) {
        const text = await res.text();
        throw new Error('Failed to fetch top tracks: ' + text);
    }
    const data = await res.json();
    return data.items || [];
}

async function fetchTopArtists(accessToken, limit = 50, time_range = 'medium_term') {
    const url = `https://api.spotify.com/v1/me/top/artists?limit=${limit}&time_range=${time_range}`;
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + accessToken } });
    if (!res.ok) {
        const text = await res.text();
        throw new Error('Failed to fetch top artists: ' + text);
    }
    const data = await res.json();
    return data.items || [];
}

function renderTopGenres(genres) {
    // genres: array of { genre, count }
    let container = document.getElementById('genres-container');
    if (!container) {
        // create and insert after playlists section
        const section = document.createElement('section');
        section.id = 'genres-section';
        section.style.marginTop = '16px';
        section.innerHTML = `<h2 id="genres-title">Your Top Genres</h2><div id="genres-container"></div>`;
        const playlistsSection = document.getElementById('playlists-section');
        playlistsSection.parentNode.insertBefore(section, playlistsSection.nextSibling);
        container = document.getElementById('genres-container');
    }

    container.innerHTML = '';
    if (!genres || genres.length === 0) {
        container.textContent = 'No genres found.';
        return;
    }

    const ul = document.createElement('ul');
    ul.style.listStyle = 'none';
    ul.style.padding = '0';

    for (const g of genres) {
        const li = document.createElement('li');
        li.style.margin = '6px 0';
        li.textContent = `${g.genre} (${g.count})`;
        ul.appendChild(li);
    }

    container.appendChild(ul);
}
