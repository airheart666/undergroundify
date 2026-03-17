// ...existing code...
document.getElementById('login-button').addEventListener('click', function() {
    startLogin();
});

document.getElementById('logout-button').addEventListener('click', function() {
    logout();
});

// Small conveniences: client_id and default redirect. Update as needed.
const CLIENT_ID = 'ae3422e92ee84fc39e64181f8c17cb7f'; // keep or replace with your own
const REDIRECT_URI = window.location.origin + window.location.pathname; // dynamic redirect
const SCOPES = [
    'playlist-modify-public',
    'user-follow-read',
    'user-top-read',
    'user-library-read',
    'playlist-modify-private',
    'playlist-modify-public'
];

// Start the PKCE + Authorization Code flow
async function startLogin() {
    const codeVerifier = generateCodeVerifier();
    const codeChallenge = await generateCodeChallenge(codeVerifier);
    localStorage.setItem('spotify_code_verifier', codeVerifier);

    const params = new URLSearchParams({
        response_type: 'code',
        client_id: CLIENT_ID,
        scope: SCOPES.join(' '),
        redirect_uri: REDIRECT_URI,
        code_challenge_method: 'S256',
        code_challenge: codeChallenge
    });

    window.location.href = `https://accounts.spotify.com/authorize?${params.toString()}`;
}

// On page load, handle redirect back from Spotify
window.addEventListener('load', async () => {
    const url = new URL(window.location.href);
    const code = url.searchParams.get('code');
    const error = url.searchParams.get('error');

    if (error) {
        showStatus('Authentication error: ' + error, true);
        return;
    }

    if (code) {
        showStatus('Exchanging code for tokens...');
        try {
            await exchangeCodeForToken(code);
            // Clean URL to remove code param
            url.searchParams.delete('code');
            window.history.replaceState({}, document.title, url.pathname);
        } catch (e) {
            console.error(e);
            showStatus('Token exchange failed: ' + e.message, true);
        }
    } else {
        // If already have token, try to show profile
        const token = localStorage.getItem('spotify_access_token');
        if (token) {
            await fetchProfile(token);
            await initUndergroundifyUI(token);
        }
    }
});

function logout() {
    localStorage.removeItem('spotify_access_token');
    localStorage.removeItem('spotify_refresh_token');
    localStorage.removeItem('spotify_token_expires_at');
    localStorage.removeItem('spotify_code_verifier');
    showStatus('Logged out');
}

function showStatus(message, isError = false) {
    const el = document.getElementById('status');
    if (!el) return;
    el.textContent = message;
    el.style.color = isError ? 'crimson' : 'black';
}

// Exchange authorization code for tokens using PKCE
async function exchangeCodeForToken(code) {
    const codeVerifier = localStorage.getItem('spotify_code_verifier');
    if (!codeVerifier) throw new Error('Missing code_verifier in localStorage. Start login again.');

    const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code: code,
        redirect_uri: REDIRECT_URI,
        client_id: CLIENT_ID,
        code_verifier: codeVerifier
    });

    // Spotify's token endpoint may block CORS requests. We attempt the client-side exchange
    // but if the browser blocks it, we surface a helpful message with a backend example.
    let res, data;
    try {
        res = await fetch('https://accounts.spotify.com/api/token', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: body.toString()
        });
    } catch (networkErr) {
        throw new Error('Network error while contacting Spotify token endpoint: ' + networkErr.message + '\n\nIf this is a CORS restriction, you need a small server-side endpoint to perform the token exchange. See console for details.');
    }

    if (!res.ok) {
        const text = await res.text();
        // If Spotify returns CORS preflight/block, the fetch above would have thrown. Here it's a normal non-200 response.
        throw new Error('Token endpoint returned ' + res.status + ': ' + text);
    }

    data = await res.json();

    if (!data.access_token) throw new Error('No access_token in response');

    const now = Date.now();
    localStorage.setItem('spotify_access_token', data.access_token);
    if (data.refresh_token) localStorage.setItem('spotify_refresh_token', data.refresh_token);
    if (data.expires_in) localStorage.setItem('spotify_token_expires_at', (now + (data.expires_in * 1000)).toString());

    showStatus('Logged in — fetching profile...');
    await fetchProfile(data.access_token);
    await initUndergroundifyUI(data.access_token);
}

async function fetchProfile(accessToken) {
    try {
        const res = await fetch('https://api.spotify.com/v1/me', {
            headers: { Authorization: 'Bearer ' + accessToken }
        });

        if (!res.ok) {
            if (res.status === 401) {
                showStatus('Access token expired or invalid. Please log in again.', true);
                return;
            }
            const text = await res.text();
            showStatus('Failed to fetch profile: ' + text, true);
            return;
        }

        const profile = await res.json();
        showStatus('Hello, ' + (profile.display_name || profile.id));
    } catch (e) {
        showStatus('Failed to fetch profile: ' + e.message, true);
    }
}

// --- PKCE helpers ---
function generateCodeVerifier() {
    const array = new Uint8Array(56);
    window.crypto.getRandomValues(array);
    return base64UrlEncode(array);
}

async function generateCodeChallenge(verifier) {
    const encoder = new TextEncoder();
    const data = encoder.encode(verifier);
    const digest = await window.crypto.subtle.digest('SHA-256', data);
    return base64UrlEncode(new Uint8Array(digest));
}

function base64UrlEncode(buffer) {
    let str = '';
    const bytes = new Uint8Array(buffer);
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
        str += String.fromCharCode(bytes[i]);
    }
    return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ...existing code...
