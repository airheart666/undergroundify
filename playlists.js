// Playlists UI and Spotify actions (separate file)

document.getElementById('load-playlists-button').addEventListener('click', async function() {
    const token = localStorage.getItem('spotify_access_token');
    if (!token) { showStatus('You must be logged in to load playlists', true); return; }
    showStatus('Loading your playlists...');
    try {
        const playlists = await loadPlaylists(token);
        renderPlaylists(playlists);
        showStatus('Playlists loaded.');
    } catch (e) {
        console.error(e);
        showStatus('Failed to load playlists: ' + e.message, true);
    }
});

// Create playlist from top tracks
document.getElementById('create-from-top-button').addEventListener('click', async function() {
    const token = localStorage.getItem('spotify_access_token');
    if (!token) { showStatus('You must be logged in to create playlists', true); return; }

    const defaultName = 'Top Tracks Playlist';
    const name = prompt('Enter a name for the new playlist', defaultName);
    if (!name) return;

    showStatus('Fetching your top tracks...');
    try {
        const topTracks = await fetchTopTracks(token);
        if (!topTracks || topTracks.length === 0) {
            showStatus('No top tracks found for your account.', true);
            return;
        }

        showStatus('Creating playlist...');
        const user = await fetchCurrentUser(token);
        const playlist = await createPlaylist(token, user.id, name, 'Generated from your top tracks by Undergroundify');

        showStatus('Adding tracks to playlist...');
        // Spotify API requires URIs
        const uris = topTracks.map(t => t.uri);
        await addTracksToPlaylist(token, playlist.id, uris);

        showStatus('Playlist created successfully! Refreshing playlist list...');
        const playlists = await loadPlaylists(token);
        renderPlaylists(playlists);
    } catch (e) {
        console.error(e);
        showStatus('Failed to create playlist: ' + e.message, true);
    }
});

// --- Spotify API helpers ---
async function loadPlaylists(accessToken) {
    const playlists = [];
    let url = 'https://api.spotify.com/v1/me/playlists?limit=50';

    while (url) {
        const res = await fetch(url, {
            headers: { Authorization: 'Bearer ' + accessToken }
        });

        if (!res.ok) {
            const text = await res.text();
            throw new Error('Spotify API error: ' + text);
        }

        const data = await res.json();
        if (data.items && data.items.length) playlists.push(...data.items);
        url = data.next;
    }

    return playlists;
}

function renderPlaylists(playlists) {
    const container = document.getElementById('playlists-container');
    const title = document.getElementById('playlists-title');
    container.innerHTML = '';
    if (!playlists || playlists.length === 0) {
        title.style.display = 'none';
        container.textContent = 'No playlists found.';
        return;
    }

    title.style.display = '';

    const ul = document.createElement('ul');
    ul.style.listStyle = 'none';
    ul.style.padding = '0';

    for (const p of playlists) {
        const li = document.createElement('li');
        li.style.margin = '8px 0';
        const img = (p.images && p.images[0]) ? `<img src="${p.images[0].url}" alt="" width="48" height="48" style="vertical-align:middle;margin-right:8px;">` : '';
        li.innerHTML = `${img}<strong>${escapeHtml(p.name)}</strong> — ${p.tracks && p.tracks.total ? p.tracks.total + ' tracks' : '0 tracks'}`;
        ul.appendChild(li);
    }

    container.appendChild(ul);
}

async function fetchTopTracks(accessToken, limit = 20, time_range = 'medium_term') {
    // time_range can be 'short_term' (4 weeks), 'medium_term' (6 months), 'long_term' (several years)
    const url = `https://api.spotify.com/v1/me/top/tracks?limit=${limit}&time_range=${time_range}`;
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + accessToken } });
    if (!res.ok) {
        const text = await res.text();
        throw new Error('Failed to fetch top tracks: ' + text);
    }
    const data = await res.json();
    return data.items || [];
}

async function fetchCurrentUser(accessToken) {
    const res = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: 'Bearer ' + accessToken } });
    if (!res.ok) throw new Error('Failed to fetch current user');
    return res.json();
}

async function createPlaylist(accessToken, userId, name, description = '') {
    const url = `https://api.spotify.com/v1/users/${encodeURIComponent(userId)}/playlists`;
    const res = await fetch(url, {
        method: 'POST',
        headers: {
            Authorization: 'Bearer ' + accessToken,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name, description, public: false })
    });
    if (!res.ok) {
        const text = await res.text();
        throw new Error('Failed to create playlist: ' + text);
    }
    return res.json();
}

async function addTracksToPlaylist(accessToken, playlistId, uris) {
    const url = `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/tracks`;
    // Spotify allows up to 100 URIs per request
    for (let i = 0; i < uris.length; i += 100) {
        const chunk = uris.slice(i, i + 100);
        const res = await fetch(url, {
            method: 'POST',
            headers: {
                Authorization: 'Bearer ' + accessToken,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ uris: chunk })
        });
        if (!res.ok) {
            const text = await res.text();
            throw new Error('Failed to add tracks: ' + text);
        }
    }
}

function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>\"']/g, function (m) { return ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":"&#39;"})[m]; });
}
