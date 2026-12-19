# Låtkedjan

Samarbetsspel för Teslas bilskärm. Två spelare turas om att nämna låtar som passar ett tema. En AI-domare godkänner eller underkänner varje låt. När Spotify är kopplat startar appen den godkända låten på en Spotify-enhet. Utan Spotify ber spelaren bilen att spela låten.

## Köra lokalt

```bash
cp .env.example .env
npm install
npm run build
npm start
```

Öppna `http://localhost:8787`. Standard-PIN i `.env.example` är `2468`.

Utan `OPENAI_API_KEY` använder servern en lokal reservdomare så att spelet går att prova. Sätt nyckeln för den riktiga domaren.

Spotify kräver `SPOTIFY_CLIENT_ID` och `SPOTIFY_CLIENT_SECRET`. Lägg in redirect-URI:n `https://latkedjan.onrender.com/api/spotify/callback` i Spotify Developer Dashboard, och `http://127.0.0.1:8787/api/spotify/callback` för lokal körning. Uppspelning kräver Spotify Premium och att Spotify är öppet på en enhet, till exempel telefonen eller bilen.

Spiketestet för bilen finns på `/spike`.

## Tester

```bash
npm test
npm run eval:judge
```

`eval:judge` kräver `OPENAI_API_KEY` och kör domarens facit. Facit är ett utkast som spelarna ska granska.

## Render

Tjänsten lyssnar på `0.0.0.0:$PORT`. Gratisinstansen sparar statistik i webbläsaren. En betald instans med persistent disk kan använda `DATABASE_PATH`.
