# undergroundify

This small app demonstrates logging in to Spotify using the Authorization Code with PKCE flow from the browser.

Quick notes
- Update the `CLIENT_ID` in `login.js` with your Spotify application client ID.
- Add your app's redirect URI in the Spotify Dashboard. Use the full page URL where `index.html` is hosted (for example `https://yourdomain.com/undergroundify/` or `http://localhost:5500/` for local testing).

Browser CORS and token exchange
--------------------------------
Spotify's token endpoint may not accept direct browser POST requests from some origins (CORS), so the client-side exchange in `login.js` may fail with a network/CORS error. If that happens, use a small backend endpoint that performs the token exchange server-side.

Minimal Node/Express example (server-side exchange)
--------------------------------------------------
Install dependencies then create a server that proxies the token exchange. Replace `CLIENT_ID` and `CLIENT_SECRET` with values from your Spotify app.

```js
// server.js
const express = require('express');
const fetch = require('node-fetch');
const bodyParser = require('body-parser');

const app = express();
app.use(bodyParser.urlencoded({ extended: true }));

app.post('/exchange', async (req, res) => {
	const { code, redirect_uri } = req.body;
	const clientId = process.env.CLIENT_ID;
	const clientSecret = process.env.CLIENT_SECRET;

	const params = new URLSearchParams({
		grant_type: 'authorization_code',
		code,
		redirect_uri,
	});

	const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

	const resp = await fetch('https://accounts.spotify.com/api/token', {
		method: 'POST',
		headers: {
			'Authorization': `Basic ${basic}`,
			'Content-Type': 'application/x-www-form-urlencoded'
		},
		body: params
	});

	const data = await resp.json();
	res.json(data);
});

app.listen(3000, () => console.log('Token exchange proxy listening on :3000'));
```

Change `login.js` to send the code + code_verifier to your `/exchange` endpoint instead of calling Spotify directly if you prefer.
