# Dredge Replays

Step-by-step replays of Pauper Dredge games: self-playtest games plus MTGO casual and league matches. Open the site on any phone or computer and step through each game by action, phase or turn.

Games live in `games/<deck version>/<game type>/<match>/`. MTGO opponents are anonymised: casual matches are numbered C0001, C0002…, league matches L1-M1 (league run 1, match 1) and so on. Filter by deck, game type, play/draw or opponent archetype.

## Card review
On the games page, **Card review** walks you through every moment a card from a question in `review.json` leaves your library (opening hand, draw, mill, reveal, search). Pick an answer, add a note, and tap **Next unanswered**. Not sure yet? Keep stepping through the game: unanswered moments from earlier in the game stay listed in the review panel so you can answer them later. Answers are saved in your browser; `review_answers.csv` holds answers already shared with the site (they count as answered on every device). Use **Download CSV** / **Import CSV** to move new answers between devices. Add more questions by adding entries to `review.json`.

## Matchup primer
`primer.html` shows short priorities for each matchup: how to pace it, what to disrupt, what the opponent has trouble with, and what to watch out for. The text lives in `primer.json`; writing `{game-id}` in a bullet turns into a link to that replay. Records are match wins and losses on MTGO (not playtests) from `games/manifest.json`, so they update with every new game. The play/draw and game 1/postboard filters switch the records from matches to single games. The version picker at the top narrows records, bullets and sideboard plans to one build (`builds` in `primer.json`). Sideboard plans stay hidden until `sideboard.published` is `true`.

## Opponent brains
`opponent_brains.json` describes how a good pilot of each gauntlet deck plays against Dredge, written for an AI that reads a text snapshot of the board and says what the opponent would do. Send it `general` plus `matchups["<deck name>"].plan`. Lines tagged [G] come from logged games, [P] is provisional (one game) and [T] is theory; `basis` says which kind a matchup mostly rests on.
