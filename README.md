# GiftMarket Telegram Gifts MVP

A Telegram bot + Mini App starter focused on Telegram Gifts / collectible gifts (not generic TON NFTs).

## What works in this MVP
- Responsive dark minimalist Mini App
- Demo gift catalog with search and category filtering
- Favorite list saved per Telegram user ID (local JSON storage for development)
- Listing creation and cancellation in a local demo marketplace
- User profile and transaction/order activity
- Telegram bot `/start`, `/market`, `/help` with Mini App launch button
- Telegram Mini App initData verification when `BOT_TOKEN` is configured

## Important limits (not faked)
- Demo catalog entries are sample data, not live Telegram inventory or real floor prices.
- Listings and purchases are local demo records. No gift is actually transferred or escrowed.
- Telegram Bot API does not provide a general bot method to purchase Stars and credit them to another user's personal Stars balance. Do not advertise automatic Stars top-ups until you have an authorized provider / documented integration.
- Stars invoices charge the user in XTR for a digital product sold by your bot; they do not top up the buyer's personal Stars balance.
- Real Telegram Gift trading requires an approved/working marketplace or MTProto integration, secure custody/escrow design, transaction verification and operational controls. This starter intentionally does not ask for user session strings, passwords, or seed phrases.

## Run locally
1. Install Node.js 18+
2. Copy `.env.example` to `.env` and set `BOT_TOKEN`.
3. `npm install`
4. `npm start`
5. Open `http://localhost:3000`

For Telegram Mini App testing, deploy behind HTTPS and set `WEBAPP_URL`, then configure BotFather -> Bot Settings -> Menu Button / Mini App.

## Production work remaining
- Replace sample catalog with a licensed/authorized data source
- Integrate a legitimate gift marketplace API or official gift transfer workflow
- Implement verified settlement, escrow and custody policies (prefer non-custodial)
- Configure payment provider for any fiat order flow, if permitted
- Legal/compliance review, fraud prevention, monitoring, backups and database migration to PostgreSQL
- Do not collect Telegram login codes, 2FA passwords, session strings, wallet seed phrases or private keys
