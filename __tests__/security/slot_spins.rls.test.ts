/**
 * RLS, CL, Secure the slot_spins table.
 *
 * Before supabase/rls-slot-spins.sql is run (with RLS off, see
 * supabase/rls-slot-spins-before.sql), every attack here FAILS.
 * After it is run, they all PASS.
 */
import { describeSlotSpinsRlsSuite } from './rls-suite';

describeSlotSpinsRlsSuite('slot_spins');
