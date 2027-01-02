# 25. Staging smoke test

## Preparation

Open two separate browser sessions at the staging address. The example uses two players and three columns so one game tests blank, duplicate and sole-answer scoring outcomes. Record the frontend and API versions, test room code, device type, and start time.

| Step | Procedure | Expected |
|---|---|---|
| 1 | Ana creates a room and shares the link. Boris opens it directly in a separate session. | The page loads after a refresh; the lobby shows two distinct players. |
| 2 | Ana starts a round. | Both devices show the same letter and server deadline. |
| 3 | Both enter the same example beginning with the chosen letter in the first column. In the second, Ana enters a unique example and Boris leaves it empty. In the third, Boris enters an answer Ana will reject, while Ana leaves it empty. | Each player sees only their own entries and save status. |
| 4 | Ana changes her unique example before the deadline, refreshes after save confirmation, and waits for the round to end. | The new value remains saved. The server rejects an edit after the deadline. |
| 5 | In the first category, both see both answers and accept the other's. In the second, Boris abstains. In the third, Ana rejects Boris's answer before the deadline as its only eligible voter. | The first and third categories advance immediately after the final vote. The second expires after 15 seconds. The first gives 5 each, Ana's sole accepted answer gives 20, and the rejected and empty cells give 0. Totals are **Ana 25, Boris 5**. |
| 6 | Open the empty cell's details, then have both players confirm continuation. | An example or a message saying none exists appears. Exactly one new round starts after the second confirmation. |
| 7 | Disconnect one phone, restore its network, and refresh the page. | The same player returns to the same round with the correct deadline and state. |
| 8 | In a separate three-player room, have the host leave. Repeat by closing the tab and letting the return period expire. | The other two players can continue, and the designated member takes over host permissions. |

The [automated two-player check](../../../src/BrainTab.Categories.Web/e2e/tests/two-rounds.spec.ts)
uses 30-second entry windows and follows the first round with an early submission
in round two. Both players accept distinct answers in column one. Ana accepts
Boris's only answer in column two. Column three stays empty for three seconds.
The second round awards Ana 10 and Boris 30, independently of round one. The cumulative totals are Ana 35 and Boris 35, tied for first place.
Keep the physical-device and three-player host checks in the staging run.

Record each step's result, unexpected browser and API errors, and phase transition times. Repeat a short joining check with the manual code. A blocked room, wrong score, early answer disclosure, or failed invitation URL blocks the release.

[← Documentation index](../00-index.md)
