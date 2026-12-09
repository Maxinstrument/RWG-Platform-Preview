/* ============================================================
   RWG Platform — Holiday cards data layer

   Carlos, 8 Dec '26: the team handwrites holiday cards to our best
   clients, the prospects in our pipeline, and people we know we can
   help, and each person adds their own names to one shared list.

   The reason it lives here and not in a shared spreadsheet is the one
   thing a spreadsheet cannot do: tell you WHILE YOU ARE TYPING that a
   colleague already has this person. Then a client gets one card that
   two of us sign, not two cards from the same firm in the same mailbox.

     holiday_cards/{id}   one card: who it goes to, where, why, and the
                          2027 follow-up it is meant to set up. `why` is
                          notes-editor HTML (Insert date entries); older
                          cards hold plain text. assignedTo is who writes
                          it (missing = whoever added it), with assignedBy,
                          assignedByName and assignedAt saying who handed
                          it over and when. No rule change: the update rule
                          already lets the team edit everything but
                          addedBy and createdAt.

   A season is the card year, July to June, so in January, when the
   follow-ups are being booked, December's list is still the list, and
   next year's starts empty without anyone deleting anything.

   Same pattern as every other layer: live cache, optimistic local
   writes, dormant until a module calls init().
   ============================================================ */
window.RWG = window.RWG || {};

RWG.holiday = (function () {
  const db = () => RWG.fb && RWG.fb.db;
  const now = () => Date.now();
  const COLL = 'holiday_cards';

  // COI added 9 Dec '26 (Carlos): the centers of influence who send us
  // people get a card too, and they are none of the other three.
  const CATEGORIES = ['Client', 'Pipeline', 'Prospect', 'COI'];
  const CATEGORY_HINT = {
    Client: 'We serve them today',
    Pipeline: 'An open opportunity with us',
    Prospect: 'Someone we know we can help',
    COI: 'Someone who sends us referrals'
  };
  const FOLLOWUPS = ['Annual review', 'Introduction', 'Referral', 'Check-in', 'Other'];
  const STATUSES = [
    { id: 'listed', label: 'To write' },
    { id: 'written', label: 'Written' },
    { id: 'mailed', label: 'Mailed' }
  ];
  const statusLabel = (id) => (STATUSES.find(s => s.id === id) || STATUSES[0]).label;
  const nextStatus = (id) => {
    const i = STATUSES.findIndex(s => s.id === id);
    return STATUSES[(i + 1) % STATUSES.length].id;
  };

  /* When the cards have to be in the post to land before Christmas. One
     date per season. A season with no date shows no countdown.
     2026: the team was told "Friday 12/12", but 12 Dec 2026 is a Saturday.
     The Friday is used, as the earlier of the two; change it here if the
     Saturday was meant. */
  const DUE = { '2026': '2026-12-11' };

  function seasonOf(ts) {
    const d = new Date(ts == null ? now() : ts);
    return String(d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1);
  }
  const season = () => seasonOf();
  const dueDate = () => DUE[season()] || '';

  // ── live cache ──
  const cache = { cards: [] };
  let onChange = () => {};
  let me = null;
  let unsub = null;
  let started = false;
  // Bumped on every change to the cache, so work that depends on the whole
  // list (the duplicate sweep) is redone when the list moves and not on
  // every keystroke in a search box.
  let ver = 0;
  function changed() { ver++; onChange(); }

  function init(profile, cb) {
    me = profile;
    onChange = cb || (() => {});
    if (!db()) { console.warn('holiday.init: Firebase not ready'); return; }
    teardown();
    started = true;
    unsub = db().collection(COLL).where('season', '==', season()).onSnapshot(
      s => {
        cache.cards = s.docs.map(d => Object.assign({ id: d.id }, d.data()));
        cache.err = '';
        changed();
      },
      e => {
        // Said out loud rather than only logged: until the rule for this
        // collection is published, every read is refused, and an empty
        // list would look like nobody had added anyone yet.
        cache.err = (e && e.message) || 'could not read the list';
        console.error('holiday listener:', cache.err);
        changed();
      });
  }
  function teardown() {
    if (unsub) { try { unsub(); } catch (e) {} }
    unsub = null; started = false; cache.cards = []; cache.err = '';
  }
  const isStarted = () => started;
  const error = () => cache.err || '';

  // ── reads ──
  const all = () => cache.cards.slice();
  const card = (id) => cache.cards.find(c => c.id === id) || null;

  // ── addresses (the same shape households and contacts use) ──
  function normAddr(a) {
    if (!a) return null;
    const t = (k) => String(a[k] == null ? '' : a[k]).trim();
    const out = { line1: t('line1'), line2: t('line2'), city: t('city'),
      state: t('state').toUpperCase().slice(0, 2), zip: t('zip') };
    return (out.line1 || out.city || out.state || out.zip) ? out : null;
  }
  // One line, the way an envelope reads it.
  function addrLine(a) {
    a = normAddr(a); if (!a) return '';
    const street = [a.line1, a.line2].filter(Boolean).join(', ');
    const town = [a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    return [street, town].filter(Boolean).join(', ');
  }
  // Mailable means a street and either a ZIP or a city to send it to.
  const mailable = (a) => { a = normAddr(a); return !!(a && a.line1 && (a.zip || a.city)); };

  // ── duplicate matching ──
  // Phone and email use the same normalisation as the leads import and the
  // contact book, so "the same" means the same thing everywhere in the CRM.
  const digits = (s) => String(s == null ? '' : s).replace(/\D/g, '');
  const phoneKey = (p) => { const d = digits(p); return d.length >= 10 ? d.slice(-10) : (d.length >= 7 ? d : ''); };
  const emailKey = (e) => { const s = String(e == null ? '' : e).trim().toLowerCase(); return /.+@.+\..+/.test(s) ? s : ''; };
  const fold = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  /* Names are compared as sets of words, with the words that dress a name
     up taken out. "Mary Smith" is inside "John & Mary Smith", and "Maria
     Garcia" is inside "Maria Elena Garcia Lopez", and both are worth a
     second look. A single word is never enough: Miami has a lot of Marias. */
  const NAME_NOISE = { and: 1, the: 1, family: 1, household: 1, mr: 1, mrs: 1, ms: 1, miss: 1,
    dr: 1, jr: 1, sr: 1, ii: 1, iii: 1, iv: 1 };
  function nameTokens(s) {
    return fold(s).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(t => t && !NAME_NOISE[t]);
  }
  function nameMatch(a, b) {
    if (a.length < 2 || b.length < 2) return false;
    const small = a.length <= b.length ? a : b, big = small === a ? b : a;
    return small.every(t => big.indexOf(t) >= 0);
  }

  /* Two cards to one mailbox are the duplicate this list most exists to
     stop: a husband added by one agent and his wife by another. Street
     words are shortened the way the post office does, and the unit number
     is kept, so two flats in one building are not the same address. */
  const STREET = { street: 'st', avenue: 'ave', av: 'ave', road: 'rd', drive: 'dr', boulevard: 'blvd',
    court: 'ct', lane: 'ln', place: 'pl', terrace: 'ter', circle: 'cir', parkway: 'pkwy',
    highway: 'hwy', north: 'n', south: 's', east: 'e', west: 'w',
    northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw' };
  function addrKey(a) {
    a = normAddr(a); if (!a || !a.line1) return '';
    const where = digits(a.zip).slice(0, 5) || fold(a.city).trim();
    if (!where) return '';
    const line = fold(a.line1).replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean)
      .map(w => STREET[w] || w).join(' ');
    return line + '#' + digits(a.line2) + '|' + where;
  }

  /* Every card this person might already be on, strongest first.
       block  same person in the CRM, or the same email. Not added again:
              you sign the existing card instead.
       else   same phone, a name that matches, the same mailing address or
              the same household. Probably the same card, so the person
              adding has to say it is a different one. */
  const keysFor = (f) => ({ ek: emailKey(f.email), pk: phoneKey(f.phone),
    nt: nameTokens(f.name), ak: addrKey(f.address) });
  /* A card's keys are worked out once and kept until a field they come
     from changes. Folding accents and shortening street names is cheap
     once and expensive three hundred times per keystroke. */
  const keyMemo = {};
  function cardKeys(c) {
    const sig = [c.name, c.email, c.phone, JSON.stringify(c.address || null)].join('\u0001');
    const m = keyMemo[c.id];
    if (m && m.sig === sig) return m.k;
    const k = keysFor(c);
    keyMemo[c.id] = { sig: sig, k: k };
    return k;
  }

  function matches(f, ignoreId) {
    f = f || {};
    const fk = (f.id && f.id === ignoreId && card(f.id) === f) ? cardKeys(f) : keysFor(f);
    const out = [];
    cache.cards.forEach(c => {
      if (c.id === ignoreId) return;
      const ck = cardKeys(c);
      const why = [];
      let block = false;
      if (f.contactId && c.contactId === f.contactId) { why.push('CRM record'); block = true; }
      if (fk.ek && ck.ek === fk.ek) { why.push('email'); block = true; }
      if (fk.pk && ck.pk === fk.pk) why.push('phone');
      if (nameMatch(fk.nt, ck.nt)) why.push('name');
      if (fk.ak && ck.ak === fk.ak) why.push('mailing address');
      else if (f.householdId && c.householdId === f.householdId) why.push('household');
      if (why.length) out.push({ card: c, block: block, why: why });
    });
    return out.sort((a, b) => (b.block - a.block) || (b.why.length - a.why.length));
  }

  /* Every card that looks like another card on the list. The add window
     stops a duplicate being typed, but two people can still add the same
     client in the same minute, and a partner needs to be able to find
     those. Swept once per change to the list, not once per paint. */
  let sweep = { ver: -1, ids: {} };
  // Somebody already said these two are different people, when they ticked
  // the box on the way in. A pair stays a suspect only until it is answered.
  const answered = (a, b) => (a.notDupOf || []).indexOf(b.id) >= 0 || (b.notDupOf || []).indexOf(a.id) >= 0;
  function suspects() {
    if (sweep.ver === ver) return sweep.ids;
    const ids = {};
    cache.cards.forEach(c => { if (matches(c, c.id).some(x => !answered(c, x.card))) ids[c.id] = 1; });
    sweep = { ver: ver, ids: ids };
    return ids;
  }

  /* Who writes the card. Carlos, 9 Dec '26: "I would like to be able to
     assign certain people/prospects in this Holiday Cards area to other
     agents." Whoever adds a person writes their card unless it is assigned
     to someone else; then it is that person's card to write, and to follow
     up on in January. Cards from before assigning existed have no
     assignedTo, and stay with whoever added them. */
  const owner = (c) => (c && (c.assignedTo || c.addedBy)) || null;

  // Everyone whose name goes on the card: who writes it, then who signed on.
  // A person who added a card and then assigned it away is off it, as they
  // meant to be; one click on "Sign this card too" puts them back.
  function signers(c) {
    const ids = [owner(c)].concat(c.cosigners || []).filter(Boolean);
    return ids.filter((id, i) => ids.indexOf(id) === i);
  }
  const isMine = (c, uid) => !!uid && signers(c).indexOf(uid) >= 0;

  /* The "why" box is the CRM's notes editor now (Insert date, bold, lists),
     so it is stored as HTML, like a task's note. Anything that wants a
     line of text from it (the table, the search, the duplicate panel, the
     export) reads it through here. Cards typed before the change are plain
     text and come through unchanged. */
  const ENT = [[/&nbsp;/gi, ' '], [/&lt;/gi, '<'], [/&gt;/gi, '>'], [/&quot;/gi, '"'],
    [/&#0*39;|&apos;/gi, "'"], [/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n))],
    [/&amp;/gi, '&']];   // ampersand last, so one decode cannot feed the next
  function plain(html) {
    let s = String(html == null ? '' : html);
    s = s.replace(/<\s*br\s*\/?\s*>/gi, '\n')
      .replace(/<\s*li\b[^>]*>/gi, '\n• ')
      .replace(/<\s*\/?\s*(div|p|ul|ol|li|h[1-6])\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, '');
    ENT.forEach(e => { s = s.replace(e[0], e[1]); });
    return s.replace(/ /g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n')
      .replace(/\n{2,}/g, '\n').trim();
  }
  // Room for a season of dated entries. Refused above this rather than
  // cut, because cutting HTML can cut a tag in half.
  const WHY_MAX = 20000;

  // ── writes ──
  function stripId(o) { const p = Object.assign({}, o); delete p.id; return p; }
  function clean(f) {
    const t = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
    const U = RWG.ui;
    let why = String(f.why == null ? '' : f.why).trim();
    if (U && U.cleanHtml) why = U.cleanHtml(why);
    // The screen refuses a note this long. Anything that gets here anyway is
    // kept as its words, cut on a word and not inside a tag.
    if (why.length > WHY_MAX) why = plain(why).slice(0, WHY_MAX / 2).replace(/[&<>]/g, ' ');
    return {
      name: t(f.name, 120),
      category: CATEGORIES.indexOf(f.category) >= 0 ? f.category : 'Client',
      email: t(f.email, 160),
      phone: t(f.phone, 40),
      address: normAddr(f.address),
      why: why,
      followUpType: FOLLOWUPS.indexOf(f.followUpType) >= 0 ? f.followUpType : '',
      followUp: t(f.followUp, 800),
      contactId: f.contactId || null,
      householdId: f.householdId || null,
      leadId: f.leadId || null,
      notDupOf: Array.isArray(f.notDupOf) ? f.notDupOf.filter(x => typeof x === 'string').slice(0, 20) : []
    };
  }
  const stamp = () => ({ updatedAt: now(), updatedBy: (me && me.id) || null, updatedByName: (me && me.name) || '' });
  const FV = () => window.firebase && firebase.firestore && firebase.firestore.FieldValue;

  // A refused write puts the card back exactly: fields the write added are
  // taken off again, not left behind on the screen.
  function restore(c, before) {
    Object.keys(c).forEach(k => { if (!(k in before)) delete c[k]; });
    Object.assign(c, before);
  }

  const nameOf = (uid) => {
    const u = RWG.data && RWG.data.user ? RWG.data.user(uid) : null;
    return (u && u.name) || (me && uid === me.id ? me.name || '' : '');
  };
  // Who it went to, who sent it and when, so the card can say "assigned
  // by Carlos, 2 hours ago" the way a task says who gave it to you.
  const assignFields = (uid) => ({
    assignedTo: uid, assignedToName: nameOf(uid),
    assignedBy: (me && me.id) || null, assignedByName: (me && me.name) || '',
    assignedAt: now()
  });

  /* Each write returns its promise so the screen can say when it failed.
     The one failure everybody will meet first is a rule that has not been
     published yet, and a card that silently vanished would teach the team
     the list does not work. */
  function add(f) {
    const ref = db().collection(COLL).doc();
    const c = Object.assign(clean(f), {
      id: ref.id,
      season: season(),
      status: 'listed', statusAt: null, statusBy: null, statusByName: '',
      cosigners: [],
      addedBy: (me && me.id) || null, addedByName: (me && me.name) || '',
      createdAt: now()
    }, assignFields(f.assignedTo || (me && me.id) || null), stamp());
    cache.cards.unshift(c); changed();
    return ref.set(stripId(c)).then(() => c).catch(e => {
      cache.cards = cache.cards.filter(x => x.id !== c.id); changed();
      throw e;
    });
  }

  function save(id, f) {
    const c = card(id); if (!c) return Promise.reject(new Error('That card is no longer on the list.'));
    const before = Object.assign({}, c);
    const patch = Object.assign(clean(f), stamp());
    // Only a real change of hands is stamped, so opening a card and saving
    // a new address does not make it look freshly assigned.
    if (f.assignedTo && f.assignedTo !== owner(c)) Object.assign(patch, assignFields(f.assignedTo));
    Object.assign(c, patch); changed();
    return db().collection(COLL).doc(id).update(patch).then(() => c).catch(e => {
      restore(c, before); changed();
      throw e;
    });
  }

  /* Hand one card or many to a teammate, in one write, so a partner moving
     twenty cards sees one repaint and one answer. Cards already theirs are
     left alone. Resolves with how many actually moved. */
  function assignMany(ids, uid) {
    if (!uid) return Promise.resolve(0);
    const list = (ids || []).map(card).filter(c => c && owner(c) !== uid);
    if (!list.length) return Promise.resolve(0);
    const befores = list.map(c => Object.assign({}, c));
    const b = db().batch();
    list.forEach(c => {
      const patch = Object.assign(assignFields(uid), stamp());
      Object.assign(c, patch);
      b.update(db().collection(COLL).doc(c.id), patch);
    });
    changed();
    return b.commit().then(() => list.length).catch(e => {
      list.forEach((c, i) => restore(c, befores[i])); changed();
      throw e;
    });
  }
  const assign = (id, uid) => assignMany([id], uid);

  function setStatus(id, status) {
    const c = card(id); if (!c) return Promise.resolve(null);
    const before = Object.assign({}, c);
    const patch = Object.assign({
      status: status, statusAt: now(),
      statusBy: (me && me.id) || null, statusByName: (me && me.name) || ''
    }, stamp());
    Object.assign(c, patch); changed();
    return db().collection(COLL).doc(id).update(patch).catch(e => {
      restore(c, before); changed();
      throw e;
    });
  }

  /* Signing a colleague's card rather than starting a second one. A list
     union, not a rewritten list, so two people signing in the same second
     both end up on it. */
  function cosign(id, on) {
    const c = card(id); if (!c || !me) return Promise.resolve(null);
    const fv = FV();
    const before = (c.cosigners || []).slice();
    const list = before.filter(x => x !== me.id);
    if (on) list.push(me.id);
    c.cosigners = list; changed();
    const patch = Object.assign({
      cosigners: fv ? (on ? fv.arrayUnion(me.id) : fv.arrayRemove(me.id)) : list
    }, stamp());
    return db().collection(COLL).doc(id).update(patch).catch(e => {
      c.cosigners = before; changed();
      throw e;
    });
  }

  // The adder or a partner (the screen hides the button; the rule enforces
  // it). Through the Trash, so a card removed by mistake can come back.
  function remove(id) {
    const c = card(id);
    cache.cards = cache.cards.filter(x => x.id !== id);
    changed();
    const trash = RWG.trash;
    const job = (c && trash && trash.send)
      ? trash.send(COLL, id, c, 'Holiday card: ' + (c.name || '(no name)'))
      : db().collection(COLL).doc(id).delete();
    return job.catch(e => {
      if (c) { cache.cards.unshift(c); changed(); }
      throw e;
    });
  }

  return {
    COLL, CATEGORIES, CATEGORY_HINT, FOLLOWUPS, STATUSES, statusLabel, nextStatus,
    season, seasonOf, dueDate,
    init, teardown, isStarted, error,
    all, card, owner, signers, isMine, plain, WHY_MAX,
    normAddr, addrLine, mailable,
    matches, suspects, phoneKey, emailKey, nameTokens, nameMatch, addrKey, fold,
    add, save, setStatus, cosign, assign, assignMany, remove,
    _cache: cache
  };
})();
