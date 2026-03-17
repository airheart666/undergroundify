// playlists.js — playlist UI handlers
// Shared API helpers (fetchTopTracks, fetchCurrentUser, createPlaylist,
// addTracksToPlaylist, loadPlaylists, escapeHtml) live in spotify-api.js.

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

document.getElementById('create-from-top-button').addEventListener('click', async function() {
    const token = localStorage.getItem('spotify_access_token');
    if (!token) { showStatus('You must be logged in to create playlists', true); return; }

    const name = prompt('Enter a name for the new playlist', 'Top Tracks Playlist');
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
        await addTracksToPlaylist(token, playlist.id, topTracks.map(t => t.uri));

        showStatus('Playlist created successfully! Refreshing playlist list...');
        renderPlaylists(await loadPlaylists(token));
    } catch (e) {
        console.error(e);
        showStatus('Failed to create playlist: ' + e.message, true);
    }
});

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
        const img = (p.images && p.images[0])
            ? `<img src="${p.images[0].url}" alt="" width="48" height="48" style="vertical-align:middle;margin-right:8px;">`
            : '';
        li.innerHTML = `${img}<strong>${escapeHtml(p.name)}</strong> — ${p.tracks && p.tracks.total ? p.tracks.total + ' tracks' : '0 tracks'}`;
        ul.appendChild(li);
    }

    container.appendChild(ul);
}
