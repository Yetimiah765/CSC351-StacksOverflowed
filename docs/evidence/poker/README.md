# Poker evidence screenshots (JN)

Screenshots of the poker room working on the live site (https://csc-351-stacks-overflowed-ve4y.vercel.app), taken on December 6, 2026 with throwaway test accounts in headless Chrome, plus one evidence page per SRS item listing the automated tests that check it (all passing at commit 0f87d66) and, for the server items, live data from the running site. Each SRS card on the project board links the ones that apply to it.

## ui/ (the running app)

| File | What it shows | SRS |
|---|---|---|
| [01-lobby.jpg](ui/01-lobby.jpg) | The poker lobby on the live site: six tables, each 6-max, with live seat counts. | SRS-NFR-022, SRS-1.8 |
| [02-pick-seat.jpg](ui/02-pick-seat.jpg) | Picking an open seat (seat 1) at Low Stakes 1; the buy-in form opens. | SRS-1.1 |
| [03-buyin-out-of-range.jpg](ui/03-buyin-out-of-range.jpg) | A buy-in below the 250–1000 range (50x–200x the big blind) is refused: "Minimum buy-in is 250." | SRS-1.3, SRS-NFR-021 |
| [04-buyin-refused-balance.jpg](ui/04-buyin-refused-balance.jpg) | The poker server refuses a 250 buy-in above the account balance: "That buy-in exceeds your balance." | SRS-1.3, SRS-1.6 |
| [05-seat-taken.jpg](ui/05-seat-taken.jpg) | Two players tried to sit in seat 1 at once; the second is refused: "That seat is already taken." | SRS-1.5, SRS-1.6 |
| [06-seated-waiting.jpg](ui/06-seated-waiting.jpg) | Seated with a 250 buy-in: balance 5,000 → 4,750 and a 250 stack; the table waits for players (1/3); no photo shows the default picture. | SRS-1.1, SRS-1.2, SRS-20.2, SRS-20.5, SRS-20.6, SRS-8.2 |
| [07-countdown.jpg](ui/07-countdown.jpg) | The third player sits down and the next hand counts down from 5 seconds. | SRS-20.1, SRS-20.3, SRS-NFR-016 |
| [08-hand-dealt.jpg](ui/08-hand-dealt.jpg) | Hand #1 dealt: button, posted SB 2 and BB 5 (current bet 5), own hole cards face up and others face down, the active turn with its countdown, and Fold / Call 3 / Raise to 10 (10–250). | SRS-13.1, SRS-13.3, SRS-13.4, SRS-14.1, SRS-14.2, SRS-14.3, SRS-14.4, SRS-14.7, SRS-16.2, SRS-6.1, SRS-3.2, SRS-4.1, SRS-15.2, SRS-15.4, SRS-15.5, SRS-18.1, SRS-NFR-018 |
| [09-near-removal-warning.jpg](ui/09-near-removal-warning.jpg) | After 3 timed-out hands in a row: "If it times out in 1 more hand, you'll be removed from the table." | SRS-9.5, SRS-9.8 |
| [10-removed-timeouts.jpg](ui/10-removed-timeouts.jpg) | Removed after 4 timed-out hands in a row: seat released and the stack returned to the balance (4,750 → 4,998). | SRS-9.7, SRS-9.9, SRS-9.10, SRS-9.11, SRS-NFR-014, SRS-20.2 |
| [11-flop-check.jpg](ui/11-flop-check.jpg) | The flop dealt (3 cards); first to act after the button checks; the next player is on the clock. | SRS-17.1, SRS-17.2, SRS-18.2, SRS-18.7 |
| [12-river-hand-name.jpg](ui/12-river-hand-name.jpg) | The river dealt (5 cards) and the player's best hand named: "Straight, Jack-high". | SRS-17.5, SRS-17.6, SRS-5.1 |
| [13-preflop-blinds-button.jpg](ui/13-preflop-blinds-button.jpg) | Hand #13 preflop: the dealer button (D), the small blind 2 and big blind 5 marked SB/BB. | SRS-13.2, SRS-13.5, SRS-14.1, SRS-14.2, SRS-14.8 |
| [14-showdown-reveal.jpg](ui/14-showdown-reveal.jpg) | Showdown: every in-hand player's cards revealed with hand names; the winner (Two pair) takes the pot; next hand in 10. | SRS-6.2, SRS-5.1, SRS-5.6, SRS-17.9, SRS-18.9, SRS-20.3 |
| [15-turn-dealt.jpg](ui/15-turn-dealt.jpg) | The turn dealt (4th card); the player's hand updates to "Two pair, Fives and Twos". | SRS-17.3, SRS-17.4, SRS-18.3 |
| [16-preflop-blinds-call.jpg](ui/16-preflop-blinds-call.jpg) | Preflop: blinds posted automatically (SB 2, BB 5), a call of 5, and the next player to act. | SRS-14.3, SRS-14.4, SRS-14.7, SRS-18.1, SRS-18.4 |
| [17-no-bet-options.jpg](ui/17-no-bet-options.jpg) | No bet faced on the flop: Fold / Check / Bet, with the minimum opening bet 5 (the big blind) up to all-in (245). | SRS-15.1, SRS-15.3, SRS-15.6, SRS-18.2, SRS-18.8 |
| [18-check-callout.jpg](ui/18-check-callout.jpg) | A player's action shown to the whole table ("CHECK! blakegv65 checks") while it is the player's turn. | SRS-3.2, SRS-18.5 |
| [19-left-back-to-lobby.jpg](ui/19-left-back-to-lobby.jpg) | Leaving between hands (not in the hand): back in the lobby with the 250 stack returned to the balance. | SRS-21.1 |
| [20-newcomer-choice.jpg](ui/20-newcomer-choice.jpg) | A new player whom the button is about to reach: sit out one hand free, or "Post 7 and play next hand" (live BB 5 + dead SB 2). | SRS-11.3, SRS-11.13, SRS-11.14, SRS-11.16 |
| [21-newcomer-skipped-by-button.jpg](ui/21-newcomer-skipped-by-button.jpg) | The new player sits out the hand ("NEXT HAND") while the button skips them; they are dealt in free next hand. | SRS-11.13, SRS-11.15 |
| [22-leaving-after-this-hand.jpg](ui/22-leaving-after-this-hand.jpg) | Leaving while still in a hand: "Leaving after this hand"; the player is removed once the hand ends. | SRS-21.2, SRS-21.3 |
| [25-disconnected-seat.jpg](ui/25-disconnected-seat.jpg) | A player silent for 30 seconds is marked DISCONNECTED and their hand is folded for them when facing a bet. | SRS-10.1, SRS-2.3, SRS-9.2 |
| [26-missed-bb-not-dealt-in.jpg](ui/26-missed-bb-not-dealt-in.jpg) | The disconnected player is not dealt into the next hand and carries a missed big blind marker (BB). | SRS-9.1, SRS-11.1, SRS-11.12 |
| [27-reconnected-waiting-bb.jpg](ui/27-reconnected-waiting-bb.jpg) | Back after reconnecting: same seat and stack, labelled "WAITING FOR BB" with the BB marker. | SRS-10.3, SRS-2.1, SRS-2.4, SRS-9.3, SRS-11.5, SRS-11.12 |
| [28-tab-closed-disconnected.jpg](ui/28-tab-closed-disconnected.jpg) | Closing the browser tab marks the player disconnected at once. | SRS-10.2 |
| [29-missed-blinds-markers.jpg](ui/29-missed-blinds-markers.jpg) | Missed blinds recorded on the absent player; the player who was waiting re-entered on the big blind with markers cleared. | SRS-11.1, SRS-11.5, SRS-11.10 |
| [30-post-missed-blinds-panel.jpg](ui/30-post-missed-blinds-panel.jpg) | The returning player: "You owe the big blind… or post 5 to play the next hand." | SRS-11.6, SRS-2.1 |
| [31-sb-bb-owed-cant-post-yet.jpg](ui/31-sb-bb-owed-cant-post-yet.jpg) | Both blinds owed (SB+BB): post 7 (live BB 5 + dead SB 2), refused while a blind or the button is about to reach the seat. | SRS-11.2, SRS-11.4, SRS-11.7, SRS-11.8, SRS-11.9 |
| [35-busted-panel.jpg](ui/35-busted-panel.jpg) | Out of chips after an all-in: "You're out of chips", buy back in or leave, with a countdown to choose. | SRS-12.1, SRS-12.2, SRS-12.3, SRS-12.9, SRS-12.10, SRS-NFR-015 |
| [36-allin-runout-side-pot.jpg](ui/36-allin-runout-side-pot.jpg) | All-in hand: every hand revealed, "All-in — board run out", main pot 645 and a side pot of 100 to a different player. | SRS-6.4, SRS-6.5, SRS-15.7, SRS-17.8, SRS-19.1, SRS-19.2, SRS-19.3, SRS-19.4, SRS-5.6 |
| [37-buyback-out-of-range.jpg](ui/37-buyback-out-of-range.jpg) | Buying back in above the range is refused: "Maximum buy-in is 1000." | SRS-12.6, SRS-NFR-021 |
| [38-buyback-refused-balance.jpg](ui/38-buyback-refused-balance.jpg) | The server refuses a buy-back above the balance: "That buy-in exceeds your balance." | SRS-12.7, SRS-12.8 |
| [39-bought-back-in.jpg](ui/39-bought-back-in.jpg) | Bought back in with 250: stack 250, balance 4,731 → 4,481, back in the game at the same seat. | SRS-12.4, SRS-12.5 |
| [40-while-you-were-away.jpg](ui/40-while-you-were-away.jpg) | Opening the site after being removed while disconnected: "While you were away… removed because you were disconnected for more than 2 minutes. Your chips have been returned." | SRS-9.12, SRS-9.4, SRS-NFR-013 |
| [41-auto-fold-on-timeout.jpg](ui/41-auto-fold-on-timeout.jpg) | Turn timer ran out while facing a bet: folded automatically ("FOLD…") and the turn moves on. | SRS-4.3, SRS-4.4, SRS-NFR-018 |
| [42-auto-check-on-timeout.jpg](ui/42-auto-check-on-timeout.jpg) | Turn timer ran out with nothing to call: checked automatically and the turn moves on. | SRS-4.2, SRS-4.4 |
| [43-timeout-count-3.jpg](ui/43-timeout-count-3.jpg) | The timed-out-hands counter at 3, shown to the player. | SRS-9.5, SRS-9.8 |
| [44-timeout-count-reset.jpg](ui/44-timeout-count-reset.jpg) | After acting on the next turn the counter resets to 0 and the warning is gone. | SRS-9.6 |
| [45-seat-photo.jpg](ui/45-seat-photo.jpg) | Seated players' profile pictures: an uploaded photo, and the default initial for players without one. | SRS-8.1, SRS-8.2 |
| [46-profile-window.jpg](ui/46-profile-window.jpg) | Selecting a seated player's picture opens their profile: username, picture and bio. | SRS-8.1, SRS-8.3 |
| [47-invalid-bet-amount.jpg](ui/47-invalid-bet-amount.jpg) | An invalid raise amount (3) is refused: "Raise to between 10 and 535." | SRS-15.9, SRS-15.10, SRS-15.4, SRS-15.6 |
| [48-folded-hand-not-revealed.jpg](ui/48-folded-hand-not-revealed.jpg) | At showdown the folded player's cards stay face down while the players still in show theirs. | SRS-6.3 |
| [49-win-without-showdown.jpg](ui/49-win-without-showdown.jpg) | Everyone else folded to a bet after the flop: the last player wins with no cards revealed and the uncalled bet returned. | SRS-17.7, SRS-18.6, SRS-19.5 |

## tests/ (automated tests and live data, one page per SRS item)

Each page shows the requirement, every test whose name cites it with its result and file, and live data where it applies (the public table state, poker_seats rows, the server lease, the latency and shuffle scripts).
