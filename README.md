# Rub the Lamp

A genie in a hideous second-hand lamp. Rub it, make a wish, and it builds a small tool on your page. Say "I take it back" and the genie's whole computer is rewound, so it genuinely forgets.

Built for Fly.io Hack-mas 2026.

## Run it on your computer

You need Node 22 or later, and Claude Code signed in with your own account.

    npm run dev      # then open http://127.0.0.1:8080
    npm test

Locally the genie's computer is a folder and your browser provides the voice. To talk to it with the real voice and microphone, set up the `lamp` Sprite as below and run `scripts/dev-voice.sh`, which borrows that Sprite's Deepgram connector. Set `ANTHROPIC_API_KEY` to use the Claude API instead of Claude Code.

## Run it on Fly

It uses two Sprites. `lamp` serves the page and holds everything that must survive a rewind. `genie` holds only what the genie remembers and has made, and it is the one that gets rewound.

1. Create both Sprites, and give `lamp` the Anthropic and Deepgram connectors.
2. Write `~/lamp.env` on `lamp`:

        LAMP_HOST=0.0.0.0
        PORT=8080
        LAMP_DATA=/home/sprite/data
        LAMP_GENIE_SPRITE=genie
        LAMP_GENIE_TOKEN=...       # a Sprites token limited to the genie Sprite
        LAMP_CLAUDE_URL=...        # the Anthropic connector's gateway address
        LAMP_DEEPGRAM_URL=...      # the Deepgram connector's gateway address
        LAMP_CREDIT_USD=5          # the credit you bought
        LAMP_SHARE_USD=0.20        # what one person may spend
        LAMP_SHARE_HOURS=3         # before their share fills up again

3. Run `scripts/deploy.sh`.

## How it works

- **The rewind is real.** A checkpoint is taken before each wish changes anything. Taking a wish back restores the genie's whole Sprite, including the conversation it remembers.
- **Everyone has a room.** Visitors share that Sprite, so before a rewind everybody else's rooms are carried out, and afterwards they are put back.
- **Fly connectors** carry the genie's thinking (Claude), its voice and its hearing (both Deepgram). The API keys never reach the app.
- **It sleeps when idle.** The page stops asking for news when nobody is using it, so both Sprites can suspend.
- **It is careful with money.** The lamp adds up the exact cost of every reply and shows what is left. Greetings are answered for free, the same wish from two newcomers is paid for once, the instructions are cached, and under a dollar it switches to a cheaper model.
- Claude has no tools here, so a wish can only ever produce text.
- Each widget is tried in a hidden sealed frame first. If it breaks, the genie gets the error and one more try.
- Widgets have no network access and cannot see the page, your cookies or each other.

Fonts: Shrikhand and Baloo 2, both under the SIL Open Font License.
