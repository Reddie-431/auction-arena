# Auction Arena — Cricket Player Auction

A responsive browser-based IPL-style fantasy auction room for desktop and mobile. It uses Supabase for guest identity, shared room data, secure bidding and real-time updates.

## What's included

- Create a private room and share its six-character invite code.
- Up to 10 franchise teams per room; each starts with a ₹120.00 Cr purse.
- Guest join flow (no email/password sign-up required).
- Host-controlled auction start and player nominations.
- 20-second live bid timer; each valid bid resets the clock.
- Server-validated bids with a ₹0.05 Cr minimum increment.
- Purse checks, 25-player squad cap, sold/unsold handling and live squad/purse updates.
- Live auction feed, player pool and responsive mobile layout.
- Starter player pool is seeded in `supabase/schema.sql` and can be extended there.

This is an original fan-made game interface. It is not affiliated with, endorsed by, or sponsored by the Indian Premier League or the BCCI. Player pool and prices are sample game data, not current contracts or official auction values.

## 1. Create the Supabase backend

1. Create a project at [supabase.com](https://supabase.com/).
2. In the Supabase dashboard, open **Authentication → Sign In / Providers** and enable **Anonymous Sign-ins**. The app uses anonymous guest accounts so managers can join with a display name.
3. Open **SQL Editor → New query**.
4. Copy the full contents of `supabase/schema.sql` into the query editor and run it. This creates the tables, read policies, secure RPC functions, real-time publication entries and sample players.
5. Open **Project Settings → API** (sometimes labelled **Data API / API Keys**, depending on the dashboard layout). Copy the Project URL and the browser-safe **publishable key** (or legacy `anon` key).
6. Open `config.js` and replace the two placeholder strings:

```js
window.AUCTION_CONFIG = {
  SUPABASE_URL: "https://YOUR_PROJECT_ID.supabase.co",
  SUPABASE_ANON_KEY: "YOUR_PUBLISHABLE_OR_ANON_KEY"
};
```

Use only the publishable/anon key in this file. **Never put a `service_role` or secret key in browser code.** The database functions enforce who can bid, start and settle an auction.

## 2. Run it locally on your Mac

The project is plain HTML, CSS and JavaScript; there is no build step.

1. Put the `auction-arena` folder somewhere convenient.
2. Open Terminal and change into the folder. For example:

```bash
cd ~/Downloads/auction-arena
```

3. Start a local web server:

```bash
python3 -m http.server 8000
```

4. Open [http://localhost:8000](http://localhost:8000) in your browser.
5. Create a room in one browser, then open a private/incognito window or a second device and join with the invite code. You need at least two teams to start the auction.

Do not open `index.html` directly as a `file://` URL; use the local server.

## 3. Deploy it online with Vercel

1. Upload the contents of this folder to a new GitHub repository.
2. In Vercel, choose **Add New → Project** and import that repository.
3. Keep the framework preset as **Other**. Leave the build command and output directory empty (or use `.` as the output directory if Vercel asks).
4. Deploy. Since this is a static site, no server-side environment variables are needed for the current setup; `config.js` supplies the public Supabase URL/key.
5. Open the deployed site on two devices and test creating/joining a room and bidding.

For a public launch, add your production site URL to **Supabase → Authentication → URL Configuration → Site URL / Redirect URLs** if you later add redirect-based authentication. Anonymous sign-in itself does not require an email redirect.

## How an auction works

1. The host creates a room and automatically receives the first team.
2. Friends join using the six-character code; each chooses a unique team name.
3. The host starts the auction once at least two teams have joined.
4. The host nominates the next player from the pool. The opening bid is that player's base price.
5. Teams bid in ₹0.05 Cr increments. The highest team cannot bid against itself; every new bid resets the timer to 20 seconds.
6. When the timer expires, the host's browser closes the lot. The leading team wins and the price is deducted from its purse. With no bid, the player is marked unsold.
7. The host nominates the next available player.

## Important notes / current MVP limits

- The host's browser needs to stay open for automatic lot settlement when the timer reaches zero. If it closes, another host session can reopen the room; the timer will settle after it reconnects.
- The host currently nominates players in alphabetical order. Edit the `nominate_next_player` RPC if you prefer a random or manually selected nomination queue.
- There is no admin dashboard for editing the player pool yet; add/edit sample rows in `auction_players` through the Supabase Table Editor or SQL.
- One guest account can control one team in a room. A person joining again from the same browser/session is returned to their existing team.
- There is no password-protected host transfer, auction pause/resume, player search, auction analytics or persistent profile system in this first version.
- For a public event, use Supabase Auth rate limits and consider adding verified accounts, room expiry, abuse controls and host moderation.

## Project files

- `index.html` — page structure and UI
- `styles.css` — responsive visual design
- `app.js` — Supabase client, room flow, real-time subscriptions and UI rendering
- `config.js` — public Supabase project URL/key placeholders
- `supabase/schema.sql` — tables, RLS policies, secure auction functions and starter player list

