# Black Jeopardy: Christmas Edition

Jeopardy for game night. The board goes on the TV and up to 15 players buzz in from their phones. Everything runs on your laptop over your home Wi-Fi.

## Setup (about 2 minutes)

1. Install Node.js 18 or newer from https://nodejs.org if you don't already have it (check with `node -v`).
2. In this folder, run:
   ```
   npm install
   npm start
   ```
3. The terminal prints three links and a 4-digit **host key**:
   - **TV screen:** open `http://localhost:3000/tv` on the laptop connected to the TV. Click once to turn on sound and go fullscreen.
   - **Host control:** open the `/host?key=XXXX` link on **your phone**. You pick clues, open buzzers, and mark answers here. Answers show on this screen, so keep it off the TV.
   - **Players:** scan the QR code on the TV, or type in the address shown.

## Running the game

1. Wait for everyone to join in the lobby, then tap **Start game**.
2. Tap a dollar value on your phone. The clue appears on the TV.
3. Read it aloud, then tap **Open buzzers**. The first phone to buzz gets the red name on the TV.
4. Tap **Correct** or **Wrong**. A wrong answer loses the value and locks that player out, and buzzers reopen for everyone else.
5. **Reveal answer** if nobody gets it, then **Back to board**.

Other features:
- **Daily Double:** one is hidden at random on the board. The last player to answer correctly is selected automatically, and you can switch to someone else. That player enters a wager on their phone, or you can type it in for them.
- **Final Jeopardy:** players with more than $0 wager and then type an answer on their phone (45 seconds). You reveal answers from lowest score to highest and mark each one.
- **Score fixes:** the − / + buttons under each name on your host screen.
- **Dropped phones:** reopening the page reconnects players with their score intact. If the laptop restarts, `npm start` resumes the saved game. Delete `game-state.json` to start completely fresh.
- **Running it all from the laptop:** you can open `/host?key=XXXX` on the laptop instead, but if that screen is mirrored to the TV, tick **Blur answers** first.

## Editing questions

Edit `questions.json` (5 categories with 5 clues each, plus a `final`). The original holiday trivia set is saved as `questions-holiday-trivia.json`; run it with `node server.js questions-holiday-trivia.json`. Restart the server after saving. To use another question file: `node server.js my-questions.json`.

## Troubleshooting

- **Phones can't load the page:** make sure phones are on the same Wi-Fi network as the laptop. Router "guest" networks usually block this. Allow Node through the firewall when your computer asks (on a Mac: System Settings › Network › Firewall).
- **Wrong address on the TV:** if the laptop has several network adapters, the terminal lists the other addresses. Start with the right one using `PUBLIC_HOST=192.168.1.23 npm start`.
- **Other options:** `PORT=8080`, `HOST_KEY=1225`, `FINAL_SECONDS=60`, `MAX_PLAYERS=20`.
