// spotify-api.js — shared Spotify API helpers (loaded first)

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

async function fetchCurrentUser(accessToken) {
    const res = await fetch('https://api.spotify.com/v1/me', {
        headers: { Authorization: 'Bearer ' + accessToken }
    });
    if (!res.ok) throw new Error('Failed to fetch current user');
    return res.json();
}

async function loadPlaylists(accessToken) {
    const playlists = [];
    let url = 'https://api.spotify.com/v1/me/playlists?limit=50';
    while (url) {
        const res = await fetch(url, { headers: { Authorization: 'Bearer ' + accessToken } });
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

async function replacePlaylistTracks(accessToken, playlistId, uris) {
    // PUT replaces all tracks (first 100); POST appends the rest
    const url = `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/tracks`;
    const res = await fetch(url, {
        method: 'PUT',
        headers: {
            Authorization: 'Bearer ' + accessToken,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ uris: uris.slice(0, 100) })
    });
    if (!res.ok) {
        const text = await res.text();
        throw new Error('Failed to replace tracks: ' + text);
    }
    if (uris.length > 100) {
        await addTracksToPlaylist(accessToken, playlistId, uris.slice(100));
    }
}

function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]);
}
