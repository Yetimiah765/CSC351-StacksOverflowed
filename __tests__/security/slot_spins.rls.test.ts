/**
 * RLS, CL, Secure the slot_spins table.
 *
 * Our database already has RLS on for every table with no policies, which
 * blocks everyone. Before supabase/rls-slot-spins.sql is run, the attacks
 * are blocked but so is the owner: "Alice can still read her own spins"
 * FAILS. After it is run, all nine PASS: the owner can read their own
 * spins and every attack is still blocked. (On a table with RLS off, the
 * attacks themselves would fail too.)
 */
import { describeSlotSpinsRlsSuite } from './rls-suite';

describeSlotSpinsRlsSuite('slot_spins');
