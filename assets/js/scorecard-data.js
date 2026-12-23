/* ============================================================
   RWG Platform — Scorecard data layer (Firestore-backed)

   Same shape as data.js: an in-memory cache kept live by real-time
   listeners, optimistic local writes, then async persist. This is the
   only file that knows where scorecard data lives.

   Collections (all NEW — they do not exist in the live CRM, so nothing
   here can affect leads/users/reports):
     cases/{recordId}          one opportunity. Team-readable.
     weeks/{agentUid_weekEnding} one agent's weekly submission.
     config/agents             legacy-name -> account map + goals.

   Dormant until a module calls init(). The kernel does not auto-start
   it, so the platform runs fine before the Firestore rules are published.

   Money and lifecycle rules live in scorecard-config.js (RWG.scorecard).
   This file only reads/writes; it never invents a money rule.
   ============================================================ */
window.RWG = window.RWG || {};

RWG.scorecardData = (function () {
  const S = () => RWG.scorecard;
  const db = () => RWG.fb && RWG.fb.db;
  const nowISO = () => new Date().toISOString();

  let _seq = 0;
  const newRecordId = () =>
    (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
      : 'case_' + Date.now().toString(36) + (++_seq);

  const FLOW_FIELDS = [
    /* The January 2027 stages (approved 23 Dec '26) — see opp-flow.js,
       which is the only file that decides what any of these MEAN.
         sortedAt        the card has been placed under the new stages
         meetingAt       'yyyy-mm-dd' the presentation is booked for
         extendedUntil   the one extension past 30 days, tied to a meeting
         reviewAt        'yyyy-mm-dd' an Identified card comes back up
         waitingOn       client | spouse_cpa | docs | numbers | price | other
         waitingNote     what "other" is, in the notes editor's HTML. Kept when
                         the card moves on, so picking Other again finds it
         starWeek        Monday it was starred for; an old Monday is no star
         lead, alongside one opportunity at a time per household
         alongsideNote   why both run at once, when alongside is Other (editor HTML)
         saidNo*         the last no: when, why. Never cleared by a move
         teamReview*     who put it in front of the team, when and why
         teamDecidedAt   the last time the team settled it
         firstPresentedAt, fundingMeetingAt   stamped once, never erased */
    'sortedAt', 'meetingAt', 'extendedUntil', 'reviewAt', 'waitingOn', 'waitingNote',
    'starWeek', 'starBy', 'lead', 'alongside', 'alongsideNote', 'saidNoAt', 'saidNoReason',
    'teamReviewAt', 'teamReviewBy', 'teamReviewWhy', 'teamDecidedAt',
    'firstPresentedAt', 'fundingMeetingAt'];

  const CASE_FIELDS = ['recordId', 'agentUid', 'agentName', 'clientName', 'product', 'source',
    'state', 'amount', 'aum', 'coCreditUids', 'coCreditNames',
    'openedWeek', 'submittedAt', 'closedAt', 'createdAt', 'createdBy', 'updatedAt',
    // the spine + granular pipeline (phase 2)
    // contactId is who the opportunity is FOR — a person, not a family.
    // householdId rides along for the family screens, but the contact is
    // what tasks, notes and the activity feed hang off.
    'contactId', 'householdId', 'stageId', 'stageAt', 'lostReason', 'pendingClose',
    // money detail + the close (phase 2, slice 2)
    'rate', 'premiumAnnual', 'benefit', 'renewalAnnual', 'applied',
    'pendingCloseAt', 'closeNote', 'a360Recorded', 'lostBy', 'lostAt',
    // the reopen trail (22 Aug '26) — see reopenCase()
    'reopenedAt', 'reopenedBy', 'reopenedFrom'].concat(FLOW_FIELDS);

  // Passed through buildCase untouched (null when absent), so no edit
  // modal anywhere can silently strip them.
  const PASSTHROUGH = ['contactId', 'householdId', 'stageId', 'stageAt', 'lostReason', 'rate', 'premiumAnnual',
    'benefit', 'renewalAnnual', 'applied', 'pendingCloseAt', 'closeNote',
    'a360Recorded', 'lostBy', 'lostAt', 'lostFromStage',
    'reopenedAt', 'reopenedBy', 'reopenedFrom',
    'title', 'sourceNote', 'details']    // the opportunity window (phase 5.6)
    .concat(FLOW_FIELDS);

  const cache = { cases: [], weeks: [], agents: {} };
  /* Counts every change to the list above, so whoever keeps an index of it
     (opp-flow.js: which cards belong to one family) knows when to redo it. */
  let ver = 0, tell = () => {};
  const onChange = () => { ver++; tell(); };
  let me = null;
  let unsubs = [];
  let started = false;

  function init(profile, cb) {
    me = profile;
    tell = cb || (() => {});
    if (!db()) { console.warn('scorecardData.init: Firebase not ready'); return; }
    teardown();
    started = true;

    // Money follows the case rate, then the (possibly overridden) default —
    // wake the rates listener wherever the cases wake. Idempotent.
    if (RWG.scorecard && RWG.scorecard.initRates) RWG.scorecard.initRates();

    // Cases: the whole team (client names visible to all, per the current model).
    unsubs.push(db().collection('cases').onSnapshot(
      s => { cache.cases = s.docs.map(d => Object.assign({ recordId: d.id }, d.data())); onChange(); healNames(); },
      e => console.error('cases listener:', e && e.message)));

    // Weekly submissions: aggregate production, team-readable.
    unsubs.push(db().collection('weeks').onSnapshot(
      s => { cache.weeks = s.docs.map(d => Object.assign({ id: d.id }, d.data())); onChange(); healNames(); },
      e => console.error('weeks listener:', e && e.message)));

    // Legacy-name -> account map + per-agent goals.
    unsubs.push(db().collection('config').doc('agents').onSnapshot(
      d => { cache.agents = (d.exists && d.data()) || {}; onChange(); },
      e => console.error('agents config listener:', e && e.message)));
  }
  function teardown() {
    unsubs.forEach(u => { try { u(); } catch (e) {} });
    unsubs = []; started = false;
    cache.cases = []; cache.weeks = []; ver++;
  }
  const isStarted = () => started;

  // ── reads (synchronous, from the live cache) ──
  const cases = () => cache.cases.slice();
  // Rate-aware since phase 2: deriveCase honors a per-case rate/premium and
  // falls back to the product defaults, which reproduce the old numbers exactly.
  const withMoney = (c) => Object.assign({}, c,
    (S().deriveCase ? S().deriveCase(c) : S().derive(c.product, c.amount, c.aum)),
    S().deriveWeeks(c));
  const casesWithMoney = () => cache.cases.map(withMoney);
  function casesForAgent(uid) {
    return cache.cases.filter(c => c.agentUid === uid || (c.coCreditUids || []).indexOf(uid) >= 0);
  }
  const caseById = (id) => cache.cases.find(c => c.recordId === id) || null;

  const weekId = (uid, weekEnding) => uid + '_' + weekEnding;
  const weeks = () => cache.weeks.slice();
  const weekFor = (uid, weekEnding) => cache.weeks.find(w => w.id === weekId(uid, weekEnding)) || null;
  const weeksForWeek = (weekEnding) => cache.weeks.filter(w => w.weekEnding === weekEnding);

  const agentsConfig = () => Object.assign({}, cache.agents);
  const agentConfig = (uid) => cache.agents[uid] || null;

  // ── case writes ──
  // Build the stored row. openedWeek is immutable; submittedAt/closedAt are
  // write-once (only ever added, never cleared) so each week's history is
  // permanent and the Firestore rules accept the update. Admin corrections
  // that need to move a stamp go through adminSetStamps().
  function buildCase(input, existing) {
    existing = existing || {};
    const state = input.state || existing.state || 'Opened';
    const product = input.product != null ? input.product : (existing.product || '');
    const amountIn = input.amount != null ? input.amount : existing.amount;
    const aumIn = input.aum != null ? input.aum : existing.aum;
    const m = S().normalizeMoney(product, amountIn, aumIn);   // form can never set both fields

    const openedWeek = existing.openedWeek || input.openedWeek || S().currentWeekEnding();
    let submittedAt = existing.submittedAt || null;
    let closedAt = existing.closedAt || null;
    if (!submittedAt && (state === 'Submitted' || state === 'Closed')) submittedAt = nowISO();
    if (!closedAt && state === 'Closed') closedAt = nowISO();

    const out = {
      recordId: existing.recordId || input.recordId || newRecordId(),
      // Both halves of the owner follow the input together. The old code
      // froze the uid while letting the name through — so "changing the
      // owner" in the window changed who it LOOKED like it belonged to
      // while the scorecard kept crediting the original agent.
      agentUid: input.agentUid != null ? input.agentUid : (existing.agentUid || null),
      agentName: input.agentName != null ? input.agentName : (existing.agentName || ''),
      clientName: input.clientName != null ? input.clientName : (existing.clientName || ''),
      product: product,
      source: input.source != null ? input.source : (existing.source || ''),
      state: state,
      amount: m.amount,
      aum: m.aum,
      coCreditUids: input.coCreditUids || existing.coCreditUids || [],
      coCreditNames: input.coCreditNames || existing.coCreditNames || [],
      pendingClose: input.pendingClose !== undefined ? !!input.pendingClose : !!existing.pendingClose,
      openedWeek: openedWeek,
      submittedAt: submittedAt,
      closedAt: closedAt,
      createdAt: existing.createdAt || nowISO(),
      createdBy: existing.createdBy || input.createdBy || (me && me.id) || null,
      updatedAt: nowISO()
    };
    PASSTHROUGH.forEach(k => {
      out[k] = input[k] !== undefined ? input[k] : (existing[k] !== undefined ? existing[k] : null);
    });
    return out;
  }

  function saveCase(input) {
    const existing = input.recordId ? caseById(input.recordId) : null;
    const row = buildCase(input, existing);
    if (!row.agentUid) return Promise.reject(new Error('a case needs an agentUid'));
    /* Born under the new stages, so there is nothing to sort — and the
       clock needs a start: a new card is in its stage as of now. */
    if (!existing) {
      if (!row.sortedAt) row.sortedAt = nowISO();
      if (!row.stageAt) row.stageAt = nowISO();
    }
    // optimistic local update
    const i = cache.cases.findIndex(c => c.recordId === row.recordId);
    if (i >= 0) cache.cases[i] = row; else cache.cases.push(row);
    onChange();
    // Resolves the saved row: a caller creating a case needs the minted
    // recordId (the opportunity window stamps a chosen starting stage).
    return db().collection('cases').doc(row.recordId).set(row)
      .then(() => row)
      .catch(e => { console.error('save case:', e && e.message); throw e; });
  }

  // Advance/change a case's state, stamping the lifecycle as needed.
  function setCaseState(recordId, state) {
    const existing = caseById(recordId);
    if (!existing) return Promise.reject(new Error('case not found: ' + recordId));
    return saveCase(Object.assign({}, existing, { state: state }));
  }

  // ── granular pipeline moves (phase 2) ─────────────────────
  /* ── one-off: write down where the board is already drawing a case ──
     Migrated cases have no stageId. stageForCase() renders them in the
     first stage of their bucket, so the board has always LOOKED right —
     but nothing was stored, so every stage column was a guess and the
     funnel over-read its first stage.

     For these cases the drawn position IS the truth: an open case really
     is at Uncovered, and a submitted one really is at Application. This
     writes that down.

     stageAt is NOT stamped "now". Now would be a lie and it would reset
     the how-long-has-this-been-sitting-here clock on every case at once.
     The moment a case entered its bucket is already known — submittedAt
     for submitted work, createdAt for open work — so the stamp is honest
     and aging survives.

     Only ever touches cases with no stageId, so it is idempotent and it
     can never move a case somebody placed deliberately. Closed and Lost
     are skipped: their stage is implied by state and the close review is
     the only writer of closedAt. */
  function backfillStages(opts) {
    const P = RWG.pipelines;
    const targets = cache.cases.filter(c =>
      !c.stageId && c.state !== 'Closed' && c.state !== 'Lost');
    if (opts && opts.dryRun) return Promise.resolve({ count: targets.length, cases: targets });
    if (!targets.length) return Promise.resolve({ written: 0 });

    let batch = db().batch(), n = 0, written = 0;
    const commits = [];
    targets.forEach(c => {
      const stageId = P.stageForCase(c);                 // the drawn position
      const stageAt = c.state === 'Submitted'
        ? (c.submittedAt || c.createdAt || nowISO())
        : (c.createdAt || nowISO());
      const row = Object.assign({}, c, { stageId: stageId, stageAt: stageAt, updatedAt: nowISO() });
      const i = cache.cases.findIndex(x => x.recordId === c.recordId);
      if (i >= 0) cache.cases[i] = row;
      batch.set(db().collection('cases').doc(c.recordId), row);
      written++;
      if (++n === 400) { commits.push(batch.commit()); batch = db().batch(); n = 0; }
    });
    if (n) commits.push(batch.commit());
    onChange();
    return Promise.all(commits).then(() => ({ written: written }));
  }

  // Move a case to a stage on its track. Entering a Submitted-bucket
  // stage stamps submittedAt exactly once — the same write-once stamp
  // the weekly numbers already run on. Moving backward never clears a
  // stamp (the rules would refuse anyway), so history is safe from a
  // mis-drag. Won is NOT reachable here: closing goes through the
  // close review, which is the only writer of closedAt.
  /* `extra` rides in the same write: the meeting date, the review date, the
     reason. One move is one document write, so a card can never be seen
     half-moved — on a new stage with the last stage's dates still on it. */
  const writeRow = (row, what) => {
    const i = cache.cases.findIndex(c => c.recordId === row.recordId);
    if (i >= 0) cache.cases[i] = row;
    onChange();
    return db().collection('cases').doc(row.recordId).set(row).then(() => row)
      .catch(e => { console.error(what + ':', e && e.message); throw e; });
  };
  function setPipelineStage(recordId, stageId, extra) {
    const existing = caseById(recordId);
    if (!existing) return Promise.reject(new Error('case not found: ' + recordId));
    const P = RWG.pipelines;
    const bucket = P.bucketOf(existing.product, stageId);
    if (!bucket) return Promise.reject(new Error('no such stage on this track: ' + stageId));
    // The Closed bucket has stages of its own now (Delivery Requirements →
    // Close/Won). A case that is already through the close review — or at
    // its door — may park between them; that is bookkeeping, not closing,
    // and touches no stamp. An open case still cannot close itself here.
    const through = !!(existing.closedAt || existing.pendingClose);
    if (bucket === 'Closed' && !through)
      return Promise.reject(new Error('closing goes through the close review'));
    if (through && bucket !== 'Closed')
      return Promise.reject(new Error('closed business moves only between its closed stages'));

    // stageAt: when this case landed in the stage it is in now. updatedAt
    // moves for any edit, so it cannot answer "how long has this been
    // sitting here" — which is the whole question at a Monday meeting.
    const row = Object.assign({}, existing, { stageId: stageId, stageAt: nowISO(), updatedAt: nowISO() });
    /* A new stage starts clean: the deadline, the extension and the reason
       it was waiting belonged to the stage it left. What the card must
       remember for good is stamped once and never cleared here. */
    if (P.aliasStage(existing.stageId) !== stageId) {
      row.extendedUntil = null; row.waitingOn = null;
      if (stageId !== 'uncovered') row.reviewAt = null;
    }
    row.teamReviewAt = null; row.teamReviewBy = null; row.teamReviewWhy = null;
    if (!row.sortedAt) row.sortedAt = nowISO();
    Object.assign(row, extra || {});
    const told = !!extra && 'firstPresentedAt' in extra;   // asked and answered, blank included
    if (!row.firstPresentedAt && !told && (stageId === 'pres-ran' || bucket === 'Submitted')) {
      const from = P.stageForCase(existing);
      if (from === 'pres-ran') {
        // Already presented before this date was kept: the day it entered
        // that stage is the nearest true answer.
        const t = Date.parse(existing.stageAt || '');
        if (t) row.firstPresentedAt = S().easternDateKey(t);
      } else if (P.bucketOf(existing.product, from) === 'Opened') {
        // The meeting day when there was one, because the click may come later.
        const met = String(row.meetingAt || '');
        const today = S().easternDateKey(Date.now());
        row.firstPresentedAt = (met && met <= today) ? met : today;
      }
      // Already past Application with no date on file: unknown stays
      // unknown. A made-up date would be worse than a blank one.
    }
    if (bucket === 'Submitted' && !row.submittedAt) row.submittedAt = nowISO();
    if (bucket === 'Submitted' && row.state === 'Opened') row.state = 'Submitted';
    if (bucket === 'Lost') { row.state = 'Lost'; }
    return writeRow(row, 'set pipeline stage');
  }

  /* Change what a card says about itself without moving it: the star, who
     is lead, what it is waiting on. Only the fields declared above — a
     stage, a stamp or the money cannot be changed through this door. */
  function patchFlow(recordId, patch) {
    const existing = caseById(recordId);
    if (!existing) return Promise.reject(new Error('case not found: ' + recordId));
    const row = Object.assign({}, existing, { updatedAt: nowISO() });
    Object.keys(patch || {}).forEach(k => { if (FLOW_FIELDS.indexOf(k) >= 0) row[k] = patch[k]; });
    return writeRow(row, 'update card');
  }

  // Mark a case lost, always with a reason — the only honest signal
  // about why business does not close. Stamped with who and when, so
  // advisor-marked losses surface in the partner inbox.
  function markLost(recordId, reason, note) {
    const existing = caseById(recordId);
    if (!existing) return Promise.reject(new Error('case not found: ' + recordId));
    const row = Object.assign({}, existing, {
      // Remember the stage it died on — the funnel reads this to show
      // WHERE business leaks, which 'lost' alone can never say.
      lostFromStage: existing.stageId || existing.lostFromStage || null,
      stageId: 'lost', state: 'Lost', pendingClose: false,
      lostReason: (reason || 'Other') + (note ? ' — ' + note : ''),
      lostBy: (me && me.id) || null, lostAt: nowISO(),
      // Off the team's list and off the hit list. `lead` stays: a lost lead
      // is what starts the household's seven days.
      teamReviewAt: null, teamReviewBy: null, teamReviewWhy: null, starWeek: null,
      updatedAt: nowISO()
    });
    const i = cache.cases.findIndex(c => c.recordId === recordId);
    if (i >= 0) cache.cases[i] = row;
    onChange();
    return db().collection('cases').doc(recordId).set(row)
      .catch(e => { console.error('mark lost:', e && e.message); throw e; });
  }

  /* Bringing one back.
     Carlos, 22 Aug '26: "if someone puts it to lost, and we are able to
     revive it, I would like the opportunity to do it." Clients do change
     their minds, and until now a wrong click was permanent — worse than
     permanent, actually: moving a lost case's stage was never refused, it
     just left the case invisible on the board AND absent from the lost
     list, which is the quietest way a record can disappear.

     It goes back to the stage it died on, and to the state that stage
     implies rather than a guessed one — a case lost during underwriting
     comes back submitted, not reopened from scratch.

     What it does NOT do is erase the loss. The partner inbox's 30-day
     review is the firm's only audit of why business does not close, and
     it reads exactly the fields this clears; a silent un-lost would
     delete the row that review is made of. So the reason is kept as
     reopenedFrom, with who brought it back and when, and the opportunity
     window says so. The loss stops counting, which is right — it did not
     happen — but it stays legible, which is also right.

     Untouched throughout: openedWeek, submittedAt and closedAt. Those are
     write-once stamps and the scorecard counts from them; a case coming
     back from lost must not mint one it never earned. */
  function reopenCase(recordId) {
    const existing = caseById(recordId);
    if (!existing) return Promise.reject(new Error('case not found: ' + recordId));
    if (existing.state !== 'Lost') return Promise.reject(new Error('that case is not lost'));

    const P = RWG.pipelines;
    const back = existing.lostFromStage || null;
    /* The state the stage implies. bucketOf answers for a real stage;
       with no lostFromStage (a case lost before that was recorded) the
       honest fallback is the start of the board, because guessing
       "submitted" would hand the case a status nobody gave it. */
    const bucket = (back && P && P.bucketOf) ? P.bucketOf(existing.product, back) : null;
    const state = bucket === 'Submitted' ? 'Submitted' : 'Opened';

    const row = Object.assign({}, existing, {
      stageId: back || null,
      stageAt: nowISO(),
      state: state,
      pendingClose: false,
      lostReason: null, lostAt: null, lostBy: null, lostFromStage: null,
      reopenedAt: nowISO(),
      reopenedBy: (me && me.id) || null,
      reopenedFrom: existing.lostReason || 'Lost',
      updatedAt: nowISO()
    });
    const i = cache.cases.findIndex(c => c.recordId === recordId);
    if (i >= 0) cache.cases[i] = row;
    onChange();
    return db().collection('cases').doc(recordId).set(row)
      .catch(e => { console.error('reopen case:', e && e.message); throw e; });
  }

  // ── the close (phase 2, slice 2) ──────────────────────────
  // An advisor pushes a case to Won; it moves on the board but does NOT
  // count — no stamp is written. A partner's confirmation is the only
  // writer of closedAt.
  function pushWon(recordId) {
    const existing = caseById(recordId);
    if (!existing) return Promise.reject(new Error('case not found: ' + recordId));
    if (existing.closedAt) return Promise.reject(new Error('already closed'));
    // Land at the track's first Closed stage: Delivery Requirements where
    // the track has it, Won where it does not. The receipt chase starts the
    // moment the business is pushed, not after someone remembers to move it.
    const pl = RWG.pipelines.pipelineForProduct(existing.product);
    const firstClosed = pl.stages.find(s => s.bucket === 'Closed');
    const row = Object.assign({}, existing, {
      stageId: firstClosed ? firstClosed.id : 'won', pendingClose: true,
      pendingCloseAt: existing.pendingCloseAt || nowISO(),
      updatedAt: nowISO()
    });
    const i = cache.cases.findIndex(c => c.recordId === recordId);
    if (i >= 0) cache.cases[i] = row;
    onChange();
    return db().collection('cases').doc(recordId).set(row)
      .catch(e => { console.error('push won:', e && e.message); throw e; });
  }

  // Partner-only (rules enforce it): confirm the close. Snapshots the
  // applied-for money once, writes the finals, and stamps closedAt into
  // the chosen week — defaulting to when the advisor pushed it, so a
  // Friday push verified on Monday still lands in the week it was won.
  // fin: { amount|aum, rate, premiumAnnual, benefit, renewalAnnual,
  //        closedWeek ('yyyy-mm-dd' Friday), a360 (bool), note }
  function confirmClose(recordId, fin) {
    const existing = caseById(recordId);
    if (!existing) return Promise.reject(new Error('case not found: ' + recordId));
    fin = fin || {};
    const row = Object.assign({}, existing);
    if (!row.applied) {
      row.applied = {
        amount: existing.amount || 0, aum: existing.aum || 0,
        rate: existing.rate != null ? existing.rate : null,
        premiumAnnual: existing.premiumAnnual != null ? existing.premiumAnnual : null
      };
    }
    ['amount', 'aum', 'rate', 'premiumAnnual', 'benefit', 'renewalAnnual'].forEach(k => {
      if (fin[k] !== undefined) row[k] = fin[k];
    });
    // closedAt is write-once: confirming an already-closed case never moves its week.
    row.closedAt = existing.closedAt ||
      (fin.closedWeek ? fin.closedWeek + 'T12:00:00.000-05:00' : nowISO());
    if (!row.submittedAt) row.submittedAt = row.closedAt;
    row.state = 'Closed'; row.pendingClose = false;
    // Keep its closed stage: a confirmed close still waiting on the delivery
    // receipt stays in Delivery Requirements rather than teleporting to Won.
    if (RWG.pipelines.bucketOf(existing.product, existing.stageId) !== 'Closed') row.stageId = 'won';
    row.closeNote = fin.note || row.closeNote || null;
    if (fin.a360) row.a360Recorded = { by: (me && me.id) || null, at: nowISO() };
    row.updatedAt = nowISO();
    const i = cache.cases.findIndex(c => c.recordId === recordId);
    if (i >= 0) cache.cases[i] = row;
    onChange();
    return db().collection('cases').doc(recordId).set(row)
      .catch(e => { console.error('confirm close:', e && e.message); throw e; });
  }

  // Not ready after all: back to the last working stage of its track,
  // pending flag off. The partner talks to the advisor; the case waits
  // where the work actually is.
  function sendBack(recordId) {
    const existing = caseById(recordId);
    if (!existing) return Promise.reject(new Error('case not found: ' + recordId));
    const pl = RWG.pipelines.pipelineForProduct(existing.product);
    const sub = pl.stages.filter(s => s.bucket === 'Submitted');
    const backTo = sub.length ? sub[sub.length - 1].id : pl.stages[0].id;
    const row = Object.assign({}, existing, {
      stageId: backTo, pendingClose: false, updatedAt: nowISO()
    });
    const i = cache.cases.findIndex(c => c.recordId === recordId);
    if (i >= 0) cache.cases[i] = row;
    onChange();
    return db().collection('cases').doc(recordId).set(row)
      .catch(e => { console.error('send back:', e && e.message); throw e; });
  }

  function deleteCase(recordId) {
    const c = caseById(recordId);
    cache.cases = cache.cases.filter(x => x.recordId !== recordId);
    onChange();
    if (c && RWG.trash) {
      return RWG.trash.send('cases', recordId, c, c.title || c.clientName || '(unnamed case)');
    }
    return db().collection('cases').doc(recordId).delete()
      .catch(e => { console.error('delete case:', e && e.message); throw e; });
  }

  // Admin-only: correct which week each milestone lands in (the old "Correct the
  // weeks" tool). Writes the stamps directly at noon Eastern of each Friday so
  // deriveWeeks() reproduces them. Firestore rules allow admins to move stamps.
  function adminSetStamps(recordId, weeksObj) {
    const existing = caseById(recordId);
    if (!existing) return Promise.reject(new Error('case not found'));
    const toStamp = (fri) => fri ? (fri + 'T12:00:00.000-05:00') : null;
    const row = Object.assign({}, existing, { updatedAt: nowISO() });
    if (weeksObj.openedWeek != null) row.openedWeek = weeksObj.openedWeek;
    if (weeksObj.submittedWeek != null) row.submittedAt = toStamp(weeksObj.submittedWeek);
    if (weeksObj.closedWeek != null) row.closedAt = toStamp(weeksObj.closedWeek);
    // state follows the furthest stamp that still exists
    row.state = row.closedAt ? 'Closed' : (row.submittedAt ? 'Submitted' : 'Opened');
    const i = cache.cases.findIndex(c => c.recordId === recordId);
    if (i >= 0) cache.cases[i] = row;
    onChange();
    return db().collection('cases').doc(recordId).set(row)
      .catch(e => { console.error('admin set stamps:', e && e.message); throw e; });
  }

  // ── weekly submission writes ──
  // Upsert one doc per agent per week (deterministic id = idempotent).
  function saveWeek(doc) {
    if (!doc.agentUid || !doc.weekEnding) return Promise.reject(new Error('a week needs agentUid and weekEnding'));
    const id = weekId(doc.agentUid, doc.weekEnding);
    const row = Object.assign({}, doc, { id: id, updatedAt: nowISO() });
    const i = cache.weeks.findIndex(w => w.id === id);
    if (i >= 0) cache.weeks[i] = row; else cache.weeks.push(row);
    onChange();
    const payload = Object.assign({}, row); delete payload.id;
    return db().collection('weeks').doc(id).set(payload)
      .catch(e => { console.error('save week:', e && e.message); throw e; });
  }

  // Save the daily tally (and its rolled-up activity totals) WITHOUT stamping
  // the week submitted. merge:true means logging a day never wipes a previously
  // submitted week's other fields, and re-editing a day is idempotent. The
  // scorecard writes here on every daily cell change; saveWeek() finalises.
  function saveDaily(partial) {
    if (!partial.agentUid || !partial.weekEnding) return Promise.reject(new Error('daily needs agentUid and weekEnding'));
    const id = weekId(partial.agentUid, partial.weekEnding);
    const existing = cache.weeks.find(w => w.id === id) || {};
    const row = Object.assign({}, existing, partial, { id: id, updatedAt: nowISO() });
    const i = cache.weeks.findIndex(w => w.id === id);
    if (i >= 0) cache.weeks[i] = row; else cache.weeks.push(row);
    onChange();
    const payload = Object.assign({}, row); delete payload.id;
    return db().collection('weeks').doc(id).set(payload, { merge: true })
      .catch(e => { console.error('save daily:', e && e.message); throw e; });
  }

  // ── migration import (admin): write a fully-formed doc verbatim ──
  // Unlike saveCase, this preserves the exact lifecycle stamps carried over from
  // the old Sheet (it does not re-derive them from state). Idempotent: same
  // recordId overwrites, never duplicates.
  function importCase(doc) {
    if (!doc.recordId) return Promise.reject(new Error('import needs a recordId'));
    const i = cache.cases.findIndex(c => c.recordId === doc.recordId);
    if (i >= 0) cache.cases[i] = doc; else cache.cases.push(doc);
    onChange();
    return db().collection('cases').doc(doc.recordId).set(doc)
      .catch(e => { console.error('import case:', e && e.message); throw e; });
  }
  function importWeek(doc) {
    if (!doc.agentUid || !doc.weekEnding) return Promise.reject(new Error('import week needs agentUid + weekEnding'));
    const id = weekId(doc.agentUid, doc.weekEnding);
    const row = Object.assign({ id: id }, doc);
    const i = cache.weeks.findIndex(w => w.id === id);
    if (i >= 0) cache.weeks[i] = row; else cache.weeks.push(row);
    onChange();
    const payload = Object.assign({}, doc);
    return db().collection('weeks').doc(id).set(payload)
      .catch(e => { console.error('import week:', e && e.message); throw e; });
  }

  /* ── name healing (admin, once per session) ─────────────────
     The account is the identity; the stored agentName is only a label.
     Migration kept the old Sheet's spellings ("Nelson Mompierre Jr."),
     so name-keyed filters and reports split one person in two. When an
     admin session holds both the roster and the records, any label that
     disagrees with its account is rewritten to match — uid untouched,
     stamps untouched, co-credit labels rebuilt from their uids the same
     way. Runs once, says what it did, and future renames heal the same
     way the next time a partner signs in. ── */
  let healed = false;
  function healNames() {
    if (healed || !me || me.role !== 'admin') return;
    if (!cache.cases.length && !cache.weeks.length) return;
    const users = (RWG.data && RWG.data.users) ? RWG.data.users() : [];
    if (!users.length || users.length === 1) return;   // roster not live yet
    healed = true;
    const nameOf = {}; users.forEach(u => { nameOf[u.id] = u.name || ''; });
    let n = 0;
    cache.cases.forEach(c => {
      const fix = {};
      if (c.agentUid && nameOf[c.agentUid] && c.agentName !== nameOf[c.agentUid])
        fix.agentName = nameOf[c.agentUid];
      if ((c.coCreditUids || []).length && c.coCreditUids.every(u => nameOf[u])) {
        const names = c.coCreditUids.map(u => nameOf[u]);
        if (names.join('|') !== (c.coCreditNames || []).join('|')) fix.coCreditNames = names;
      }
      if (!Object.keys(fix).length) return;
      Object.assign(c, fix); n++;
      db().collection('cases').doc(c.recordId).set(fix, { merge: true })
        .catch(e => console.error('heal case name:', e && e.message));
    });
    cache.weeks.forEach(w => {
      if (!w.agentUid || !nameOf[w.agentUid] || w.agentName === nameOf[w.agentUid]) return;
      w.agentName = nameOf[w.agentUid]; n++;
      db().collection('weeks').doc(w.id).set({ agentName: nameOf[w.agentUid] }, { merge: true })
        .catch(e => console.error('heal week name:', e && e.message));
    });
    if (n) {
      onChange();
      if (RWG.ui && RWG.ui.toast) RWG.ui.toast(n + ' historical record' + (n === 1 ? '' : 's')
        + ' updated to account names — one name per person now', true);
    }
  }

  // ── config/agents (admin: migration + settings) ──
  function saveAgentsConfig(map) {
    cache.agents = Object.assign({}, map);
    onChange();
    return db().collection('config').doc('agents').set(map)
      .catch(e => { console.error('save agents config:', e && e.message); throw e; });
  }

  return {
    init, teardown, isStarted,
    cases, casesWithMoney, casesForAgent, caseById, withMoney,
    weeks, weekFor, weeksForWeek, weekId,
    agentsConfig, agentConfig,
    buildCase, saveCase, setCaseState, setPipelineStage, patchFlow, backfillStages, markLost, reopenCase,
    pushWon, confirmClose, sendBack, deleteCase, adminSetStamps,
    saveWeek, saveDaily, saveAgentsConfig, importCase, importWeek, healNames,
    CASE_FIELDS, version: () => ver, _cache: cache
  };
})();
