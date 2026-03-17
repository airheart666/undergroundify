// genres.js — derive and display top genres
// Shared API helpers (fetchTopTracks, fetchTopArtists) live in spotify-api.js.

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

async function getTopGenres(accessToken, opts = {}) {
    const trackLimit = opts.trackLimit || 50;
    const artistLimit = opts.artistLimit || 50;

    const [topTracks, topArtists] = await Promise.all([
        fetchTopTracks(accessToken, trackLimit),
        fetchTopArtists(accessToken, artistLimit),
    ]);

    // Collect unique artist IDs from tracks and top artists
    const artistIds = new Set(topArtists.map(a => a.id));
    for (const t of topTracks) {
        if (t && t.artists) t.artists.forEach(a => artistIds.add(a.id));
    }

    // Batch-fetch full artist objects (needed for genre arrays)
    const ids = Array.from(artistIds);
    const allArtists = [];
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

    // Count genre occurrences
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

function renderTopGenres(genres) {
    let container = document.getElementById('genres-container');
    if (!container) {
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
