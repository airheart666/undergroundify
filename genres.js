// genres.js — genre derivation utilities
// Shared API helpers (fetchTopTracks, fetchTopArtists) live in spotify-api.js.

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

