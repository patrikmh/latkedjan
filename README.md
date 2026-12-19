# Låtkedjan

Samarbetsspel för Teslas bilskärm. Två spelare turas om att nämna låtar som passar ett tema. En AI-domare godkänner eller underkänner varje låt. Appen spelar aldrig upp musiken själv: spelaren ber bilens röststyrning att spela låten.

## Köra lokalt

```bash
cp .env.example .env
npm install
npm run build
npm start
```

Öppna `http://localhost:8787`. Standard-PIN i `.env.example` är `2468`.

Utan `OPENAI_API_KEY` använder servern en lokal reservdomare så att spelet går att prova. Sätt nyckeln för den riktiga domaren.

Spiketestet för bilen finns på `/spike`.

## Tester

```bash
npm test
npm run eval:judge
```

`eval:judge` kräver `OPENAI_API_KEY` och kör domarens facit. Facit är ett utkast som spelarna ska granska.

## Render

Tjänsten lyssnar på `0.0.0.0:$PORT`. Gratisinstansen sparar statistik i webbläsaren. En betald instans med persistent disk kan använda `DATABASE_PATH`.
