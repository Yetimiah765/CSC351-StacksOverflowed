import { getSupabaseClient } from '../../../../lib/supabase';
import { canDouble, canSplit, handStake } from '../../../../lib/blackjack';
import { MOVE_LABELS, suggestMove, suggestionFee } from '../../../../lib/blackjackAdvice';
import { requirePlayerId } from '../auth';
import { changeBalance, finishBusy, getHand, startBusy } from '../hands';

// The AI assistant (SRS-1001 - SRS-1004). Body: { handId, step }, from the
// view the player asked on, as for a move. It only answers on the player's
// request during their turn on their round in play (SRS-1002.1): with no round
// in play it's a 404, and a round that has moved on since (another move, a
// double click, another tab) or has no hand left to play is a 409, with
// nothing taken. Takes the fee, 10% of the active hand's bet rounded up to whole
// coins (SRS-1001.1, suggestionFee()), then returns the basic-strategy move
// for the hand being played with a short reason for it (SRS-1003.1,
// lib/blackjackAdvice.ts): Double and Split are
// only suggested when the rules allow them and the balance left after the
// fee covers another bet. Nothing about the round changes, and the action
// route never looks at a suggestion, so the player can still make any legal
// move, whatever was suggested (SRS-1004.1). A balance below
// the fee is refused with an error and nothing is taken (SRS-1001.2).
// Returns { suggestion: { move, label, reason }, fee, balance, handId, step }.
// The fee is not part of the round, so it isn't in the hand history or the
// profile's money won and lost.
export async function POST(request: Request) {
  const supabase = getSupabaseClient();
  if (!supabase) return Response.json({ error: 'Supabase credentials are not configured.' }, { status: 500 });

  const { playerId, errorResponse } = await requirePlayerId(request, supabase);
  if (errorResponse) return errorResponse;

  let body: { handId?: unknown; step?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const { handId, step } = body ?? {};
  if (typeof handId !== 'number' || typeof step !== 'number' || !Number.isSafeInteger(handId)) {
    return Response.json({ error: 'Send the handId and step of the hand to get a suggestion for.' }, { status: 400 });
  }

  // Shares the moves' busy flag, so a suggestion and a move can't overlap.
  if (!startBusy(playerId!)) {
    return Response.json({ error: 'Your last move is still being played.' }, { status: 409 });
  }

  try {
    const found = await getHand(supabase, playerId!);
    if (!found.ok) return Response.json({ error: 'Unable to load your hand. Please try again.' }, { status: 500 });
    const stored = found.hand;
    // SRS-1002.1: only during the player's turn, on the move they're looking at.
    if (!stored) return Response.json({ error: 'You have no hand in play.' }, { status: 404 });
    if (stored.handId !== handId || stored.state.step !== step) {
      return Response.json({ error: 'That hand already moved on, maybe in another tab.' }, { status: 409 });
    }
    const hand = stored.state.hands[stored.state.active];
    const dealerUp = stored.state.dealerCards[0];
    if (!hand || hand.done || !dealerUp) {
      return Response.json({ error: 'There is no move to suggest right now.' }, { status: 409 });
    }

    // SRS-1001.1: the fee comes out of the balance as the suggestion is made.
    // SRS-1001.2: below the fee, the request is refused and nothing is taken.
    const fee = suggestionFee(handStake(stored.bet, hand));
    const taken = await changeBalance(supabase, playerId!, -fee);
    if (!taken.ok) {
      const error =
        taken.status === 409 && taken.error === 'That bet is more than your balance.'
          ? `You need ${fee.toLocaleString()} coins for a suggestion.`
          : taken.error;
      return Response.json({ error }, { status: taken.status });
    }

    // Double and Split cost another original bet, from what's left.
    const affordsAnother = taken.balance >= stored.bet;
    const { move, reason } = suggestMove(hand.cards, dealerUp, {
      canDouble: canDouble(stored.state) && affordsAnother,
      canSplit: canSplit(stored.state) && affordsAnother,
    });

    return Response.json(
      // SRS-1003.1: every suggestion comes with its reason.
      { suggestion: { move, label: MOVE_LABELS[move], reason }, fee, balance: taken.balance, handId, step },
      { status: 200 }
    );
  } finally {
    finishBusy(playerId!);
  }
}
