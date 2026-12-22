import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MatchDto, MeResponse, OpenRoundResponse, PredictionDto, RoundFormResponse, RoundMatchesResponse, StandingsResponse } from '@footyprophet/shared';
import { FORM_ROUNDS, RESERVED_USERNAMES, computeDisplayRound, computeRoundStatusLine, parseKickoff, formIsBlank, validateUsernameFormat } from '@footyprophet/shared';
import { apiFetch } from './api';
import Layout from './Layout';
import StandingsTable from './StandingsTable';
import { TeamLabel } from './TeamLabel';
import { buildTeamMeta, type TeamMetaLookup } from './teamMeta';
import { createRequestGuard, matchesForRound, neighbourRounds } from './roundRequests';
import './App.css';

const MAX_ROUND = 38;
/** Skeleton cards on first load: a Serie A round has 10 matches. */
const SKELETON_CARDS = 10;

type RoundState = 'past' | 'open' | 'future';
type SaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'started';

function getUrlRound(): number | null {
  const m = window.location.pathname.match(/^\/round\/(\d+)$/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return n >= 1 && n <= MAX_ROUND ? n : null;
}

function formatKickoffForCard(isoString: string): string {
  const d = parseKickoff(isoString);
  const weekday = d.toLocaleDateString('en-US', { weekday: 'short' });
  const monthDay = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  return `${weekday}, ${monthDay} · ${time}`;
}

// ── SVG icons ────────────────────────────────────────────────────────────────

function IconChevronLeft({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 18l-6-6 6-6"/>
    </svg>
  );
}

function IconChevronRight({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18l6-6-6-6"/>
    </svg>
  );
}

function IconStar({ filled }: { filled: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/>
    </svg>
  );
}

function IconLock() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
      <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
    </svg>
  );
}

// ── Prediction card (open round, not locked, signed in with username) ─────────

/** Position + form to show under a team name, for the round being viewed. */

interface PredictionCardProps {
  match: MatchDto;
  teamMeta: TeamMetaLookup;
  season: number;
  bankerIsLocked: boolean;
  onPredictionSaved: (matchId: number, pred: PredictionDto) => void;
  onBankerChange: (newBankerMatchId: number) => () => void;
}

function PredictionCard({ match, teamMeta, season, bankerIsLocked, onPredictionSaved, onBankerChange }: PredictionCardProps) {
  const { homeTeam, awayTeam } = match;
  const isBanker = match.prediction?.isBanker ?? false;

  const [mode, setMode] = useState<'edit' | 'set'>(match.prediction !== null ? 'set' : 'edit');
  const [homeGoals, setHomeGoals] = useState<number | null>(match.prediction?.homeGoals ?? null);
  const [awayGoals, setAwayGoals] = useState<number | null>(match.prediction?.awayGoals ?? null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>(match.prediction !== null ? 'saved' : 'idle');
  const [bankerLoading, setBankerLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Track latest goals for flush-on-unmount without stale closures
  const latestGoalsRef = useRef<{ home: number | null; away: number | null }>({
    home: match.prediction?.homeGoals ?? null,
    away: match.prediction?.awayGoals ?? null,
  });

  useEffect(() => {
    latestGoalsRef.current = { home: homeGoals, away: awayGoals };
  }, [homeGoals, awayGoals]);

  // On unmount (round navigation), flush any pending debounced save
  const matchIdRef = useRef(match.id);
  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        const { home, away } = latestGoalsRef.current;
        if (home !== null && away !== null) {
          void apiFetch(`/api/matches/${matchIdRef.current}/prediction`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ homeGoals: home, awayGoals: away }),
          });
        }
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function scheduleAutosave(h: number, a: number) {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setSaveStatus('saving');
    debounceRef.current = setTimeout(async () => {
      debounceRef.current = null;
      try {
        const pred = await apiFetch<PredictionDto>(`/api/matches/${match.id}/prediction`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ homeGoals: h, awayGoals: a }),
        });
        setSaveStatus('saved');
        onPredictionSaved(match.id, pred);
      } catch (e) {
        const msg = e instanceof Error ? e.message : '';
        setSaveStatus(msg.toLowerCase().includes('started') ? 'started' : 'error');
      }
    }, 300);
  }

  // Design rule: first stepper tap on a null value sets it to 0 (delta not applied)
  function handleGoalChange(field: 'home' | 'away', delta: number) {
    const rawH = homeGoals;
    const rawA = awayGoals;
    const newH = field === 'home'
      ? (rawH === null ? 0 : Math.max(0, Math.min(20, rawH + delta)))
      : rawH;
    const newA = field === 'away'
      ? (rawA === null ? 0 : Math.max(0, Math.min(20, rawA + delta)))
      : rawA;
    setHomeGoals(newH);
    setAwayGoals(newA);
    if (newH !== null && newA !== null) {
      scheduleAutosave(newH, newA);
    }
  }

  async function handleDoneOrEdit() {
    if (mode === 'set') {
      setMode('edit');
      return;
    }
    if (homeGoals === null || awayGoals === null) return; // button is visually disabled

    if (debounceRef.current) {
      // Flush: cancel debounce, save immediately before collapsing
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
      setSaveStatus('saving');
      try {
        const pred = await apiFetch<PredictionDto>(`/api/matches/${match.id}/prediction`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ homeGoals, awayGoals }),
        });
        setSaveStatus('saved');
        onPredictionSaved(match.id, pred);
        setMode('set');
      } catch (e) {
        const msg = e instanceof Error ? e.message : '';
        setSaveStatus(msg.toLowerCase().includes('started') ? 'started' : 'error');
      }
      return;
    }

    if (saveStatus === 'saved') setMode('set');
  }

  async function handleBankerClick() {
    if (bankerLoading) return;
    setBankerLoading(true);
    const rollback = onBankerChange(match.id); // optimistic update
    try {
      await apiFetch(`/api/rounds/${season}/${match.round}/banker`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchId: match.id }),
      });
    } catch {
      rollback(); // revert optimistic update
    } finally {
      setBankerLoading(false);
    }
  }

  const done = homeGoals !== null && awayGoals !== null;
  const isSet = mode === 'set' && done;
  const stepVis: React.CSSProperties['visibility'] = isSet ? 'hidden' : 'visible';

  const statusText = done
    ? (saveStatus === 'saving'   ? 'Saving…'
     : saveStatus === 'started'  ? 'This match has started · locked'
     : saveStatus === 'error'    ? 'Save failed · try again'
     : 'Saved automatically')
    : 'Set your prediction';
  const statusColor =
    (!isSet && done && saveStatus === 'started') ? 'var(--banker)'
    : (!isSet && done && saveStatus === 'error')   ? 'var(--banker)'
    : (!isSet && done && saveStatus === 'saved')   ? 'var(--good)'
    : 'var(--muted)';

  const btnBg     = isSet ? 'var(--surface)' : (done ? '#15803D' : 'var(--seg)');
  const btnColor  = isSet ? 'var(--text3)'   : (done ? '#FFFFFF'  : 'var(--muted)');
  const btnBorder = isSet ? 'var(--border)'  : (done ? '#15803D'  : 'var(--seg)');

  return (
    <>
      {/* Row 1: kickoff time + 2× button */}
      <div className="card-row-top">
        <span className="card-when">{formatKickoffForCard(match.kickoffAt)}</span>
        <button
          className={`banker-btn${isBanker ? ' banker-btn--on' : ''}${bankerIsLocked && !isBanker ? ' banker-btn--locked' : ''}`}
          onClick={handleBankerClick}
          disabled={bankerLoading || (bankerIsLocked && !isBanker)}
          aria-pressed={isBanker}
          aria-disabled={bankerIsLocked && !isBanker}
          title={bankerIsLocked && !isBanker ? 'Your 2× points match is locked in for this round.' : undefined}
        >
          {bankerIsLocked && !isBanker ? <IconLock /> : <IconStar filled={isBanker} />}
          2× points
        </button>
      </div>

      {/* Row 2: PICK / FT label row, shown on every card */}
      <CardLabels />

      {/* Row 3: Home team + stepper */}
      <div className="card-row-team">
        <TeamLabel team={homeTeam} meta={teamMeta(homeTeam.id)} />
        <div className="stepper-group">
          <button className="stepper-btn" style={{ visibility: stepVis }} onClick={() => handleGoalChange('home', -1)} aria-label="Fewer home goals">−</button>
          <span className="stepper-val" style={{ color: homeGoals === null ? 'var(--muted)' : 'var(--text)' }}>
            {homeGoals === null ? '–' : homeGoals}
          </span>
          <button className="stepper-btn" style={{ visibility: stepVis }} onClick={() => handleGoalChange('home', 1)} aria-label="More home goals">+</button>
          <FtScore match={match} side="home" />
        </div>
      </div>

      {/* Row 4: Away team + stepper */}
      <div className="card-row-team">
        <TeamLabel team={awayTeam} meta={teamMeta(awayTeam.id)} />
        <div className="stepper-group">
          <button className="stepper-btn" style={{ visibility: stepVis }} onClick={() => handleGoalChange('away', -1)} aria-label="Fewer away goals">−</button>
          <span className="stepper-val" style={{ color: awayGoals === null ? 'var(--muted)' : 'var(--text)' }}>
            {awayGoals === null ? '–' : awayGoals}
          </span>
          <button className="stepper-btn" style={{ visibility: stepVis }} onClick={() => handleGoalChange('away', 1)} aria-label="More away goals">+</button>
          <FtScore match={match} side="away" />
        </div>
      </div>

      {/* Row 5: Status text + Done/Edit button */}
      <div className="card-row-bottom">
        <span className="card-status" style={{ color: statusColor }}>
          {isSet
            ? <><span className="card-status__saved">Saved</span> · tap Edit to change</>
            : statusText
          }
        </span>
        <button
          className="card-btn"
          onClick={handleDoneOrEdit}
          aria-disabled={!isSet && !done ? 'true' : 'false'}
          style={{ background: btnBg, color: btnColor, borderColor: btnBorder }}
        >
          {isSet ? 'Edit' : 'Done'}
        </button>
      </div>
    </>
  );
}

// ── Fixture card (locked / past / future / signed-out) ───────────────────────
// Same 5-row structure as PredictionCard so all cards have the same height.

/** Row 2 of every card: column labels over the pick and the full-time score. */
function CardLabels() {
  return (
    <div className="card-row-labels">
      <div className="card-labels">
        <span className="lbl-spacer" />
        <span className="lbl-col">Pick</span>
        <span className="lbl-spacer" />
        <span className="lbl-col">FT</span>
      </div>
    </div>
  );
}

/** Full-time score for one team: the final score once finished, a muted "–" until then. */
function FtScore({ match, side }: { match: MatchDto; side: 'home' | 'away' }) {
  const score = side === 'home' ? match.homeScore : match.awayScore;
  const finished = match.status === 'finished' && score !== null;
  return <span className="ft-val">{finished ? score : '–'}</span>;
}

function FixtureCard({ match, teamMeta, isSignedIn }: { match: MatchDto; teamMeta: TeamMetaLookup; isSignedIn: boolean }) {
  const { homeTeam, awayTeam } = match;
  const isFinished = match.status === 'finished';
  const isBanker = match.prediction?.isBanker === true;
  const x2Tag = isBanker && match.prediction !== null;

  const whenText = (() => {
    const d = parseKickoff(match.kickoffAt);
    const wd = d.toLocaleDateString('en-US', { weekday: 'short' });
    const md = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const fullDate = `${wd}, ${md}`;
    if (isFinished)                    return `${fullDate} · Full time`;
    if (match.status === 'postponed')  return `${fullDate} · Postponed`;
    if (match.status === 'cancelled')  return `${fullDate} · Cancelled`;
    if (match.isLocked)                return `${fullDate} · Locked`;
    return formatKickoffForCard(match.kickoffAt);
  })();

  const ptsInfo = (() => {
    if (!isFinished || !isSignedIn) return null;
    const pts = match.prediction?.points ?? null;
    if (pts === null && !match.prediction) {
      return { text: '0 pts', cls: 'pts-badge pts-badge--muted' };
    }
    if (pts === null) return null;
    const text = pts === 0 ? '0 pts' : pts === 1 ? '+1 pt' : `+${pts} pts`;
    const cls = (pts === 2 || pts === 6) ? 'pts-badge pts-badge--banker'
      : (pts === 1 || pts === 3) ? 'pts-badge'
      : 'pts-badge pts-badge--muted';
    return { text, cls };
  })();

  const { footerText, footerColor } = (() => {
    if (isFinished) {
      const r = match.prediction?.result;
      if (r === 'exact')   return { footerText: 'Exact score',    footerColor: 'var(--good)' };
      if (r === 'outcome') return { footerText: 'Correct result', footerColor: 'var(--good)' };
      if (r === 'miss')    return { footerText: 'Wrong result',   footerColor: 'var(--muted)' };
      return { footerText: 'No pick', footerColor: 'var(--muted)' };
    }
    if (match.isLocked) {
      return {
        footerText: match.prediction ? 'Waiting for result' : 'No pick',
        footerColor: 'var(--muted)',
      };
    }
    return { footerText: '', footerColor: 'var(--muted)' };
  })();

  const homePickVal = match.prediction?.homeGoals;
  const awayPickVal = match.prediction?.awayGoals;

  return (
    <>
      {/* Row 1: kickoff time + pts badge */}
      <div className="card-row-top">
        <span className="card-when">{whenText}</span>
        {ptsInfo && <span className={ptsInfo.cls}>{ptsInfo.text}</span>}
      </div>

      {/* Row 2: PICK / FT label row, shown on every card */}
      <CardLabels />

      {/* Row 3: Home team */}
      <div className="card-row-team">
        <TeamLabel team={homeTeam} meta={teamMeta(homeTeam.id)} />
        <div className="stepper-group">
          <button className="stepper-btn" style={{ visibility: 'hidden' }} aria-hidden="true" tabIndex={-1}>−</button>
          <span className="stepper-val" style={{ color: homePickVal !== undefined ? 'var(--text)' : 'var(--muted)' }}>
            {homePickVal !== undefined ? homePickVal : '–'}
          </span>
          <button className="stepper-btn" style={{ visibility: 'hidden' }} aria-hidden="true" tabIndex={-1}>+</button>
          <FtScore match={match} side="home" />
        </div>
      </div>

      {/* Row 4: Away team */}
      <div className="card-row-team">
        <TeamLabel team={awayTeam} meta={teamMeta(awayTeam.id)} />
        <div className="stepper-group">
          <button className="stepper-btn" style={{ visibility: 'hidden' }} aria-hidden="true" tabIndex={-1}>−</button>
          <span className="stepper-val" style={{ color: awayPickVal !== undefined ? 'var(--text)' : 'var(--muted)' }}>
            {awayPickVal !== undefined ? awayPickVal : '–'}
          </span>
          <button className="stepper-btn" style={{ visibility: 'hidden' }} aria-hidden="true" tabIndex={-1}>+</button>
          <FtScore match={match} side="away" />
        </div>
      </div>

      {/* Row 5: Footer status */}
      <div className="card-row-bottom">
        <span className="card-status" style={{ color: footerColor }}>
          {footerText}
          {x2Tag && <> · <span className="x2-tag">2× points</span></>}
        </span>
      </div>
    </>
  );
}

// ── Card frame + skeleton ─────────────────────────────────────────────────────

/**
 * The card's outer box. The page keys frames by position, so the same frames stay mounted
 * from the first-load skeleton through every round switch; only what's inside changes.
 */
function CardFrame({ banker, children }: { banker: boolean; children: React.ReactNode }) {
  return <article className={`card${banker ? ' card--banker' : ''}`}>{children}</article>;
}

/** A team row placeholder: same crest, name line and five form boxes as a real team row. */
function SkeletonTeamRow() {
  return (
    <div className="card-row-team">
      <span className="team-label">
        <span className="chip" />
        <span className="team-label__text">
          <span className="team-name"><span className="skel skel--name" /></span>
          <span className="team-meta">
            <span className="form">
              {Array.from({ length: FORM_ROUNDS }, (_, i) => <span key={i} className="form__chip form__chip--empty skel-chip" />)}
            </span>
          </span>
        </span>
      </span>
      <div className="stepper-group">
        <span className="stepper-btn" style={{ visibility: 'hidden' }} />
        <span className="stepper-val"><span className="skel skel--num" /></span>
        <span className="stepper-btn" style={{ visibility: 'hidden' }} />
        <span className="ft-val"><span className="skel skel--num" /></span>
      </div>
    </div>
  );
}

/**
 * First-load placeholder with the exact 5-row structure of a real card (same classes, so
 * the same heights): header, PICK/FT labels, two team rows, footer.
 */
function SkeletonCardContent() {
  return (
    <>
      <div className="card-row-top"><span className="skel skel--when" /></div>
      <CardLabels />
      <SkeletonTeamRow />
      <SkeletonTeamRow />
      <div className="card-row-bottom"><span className="skel skel--status" /></div>
    </>
  );
}

// ── MatchCard dispatcher ──────────────────────────────────────────────────────

function MatchCard({
  match,
  teamMeta,
  season,
  roundState,
  currentUser,
  bankerIsLocked,
  onPredictionSaved,
  onBankerChange,
}: {
  match: MatchDto;
  teamMeta: TeamMetaLookup;
  season: number | null;
  roundState: RoundState;
  currentUser: MeResponse | null | undefined;
  bankerIsLocked: boolean;
  onPredictionSaved: (matchId: number, pred: PredictionDto) => void;
  onBankerChange: (newBankerMatchId: number) => () => void;
}) {
  const canPredict =
    roundState === 'open'
    && !match.isLocked
    && currentUser !== null
    && currentUser !== undefined
    && currentUser.username !== null
    && season !== null;

  if (canPredict) {
    return (
      <PredictionCard
        match={match}
        teamMeta={teamMeta}
        season={season}
        bankerIsLocked={bankerIsLocked}
        onPredictionSaved={onPredictionSaved}
        onBankerChange={onBankerChange}
      />
    );
  }

  return <FixtureCard match={match} teamMeta={teamMeta} isSignedIn={currentUser !== null && currentUser !== undefined} />;
}

// ── App ──────────────────────────────────────────────────────────────────────

export default function App() {

  // Auth state
  const [currentUser, setCurrentUser] = useState<MeResponse | null | undefined>(undefined);
  const [usernameInput, setUsernameInput] = useState('');
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [usernameSubmitting, setUsernameSubmitting] = useState(false);

  // Round state
  const [season, setSeason] = useState<number | null>(null);
  const [openRound, setOpenRound] = useState<number | null>(null);
  const [currentRound, setCurrentRound] = useState<number | null>(null);
  const [displayRound, setDisplayRound] = useState<number | null>(getUrlRound());
  // Capture the URL round present on mount (before any replaceState calls) so that
  // a stale-while-revalidate second load can still apply the fresh auto-default.
  const urlRoundOnMountRef = useRef(getUrlRound());
  // Matches by round. Every response is stored under the round it belongs to and the page
  // only shows the selected round's own entry, so a late response for a round you've
  // clicked past can never appear under another round's title. Neighbouring rounds are
  // prefetched into the same cache; a cached round is still refetched when you open it.
  const [matchesByRound, setMatchesByRound] = useState<Record<number, RoundMatchesResponse>>({});
  const [matchRequests] = useState(createRequestGuard);
  const [formRequests] = useState(createRequestGuard);
  // Error for a round, shown only while that round is selected and has nothing to show.
  const [error, setError] = useState<{ round: number | null; message: string } | null>(null);

  // Serie A table: fetched once per season (it's today's table, whatever round is viewed).
  // Form: fetched per viewed round (results from the 5 rounds before it).
  // If either fails the page still works: that part is simply not shown.
  const [standings, setStandings] = useState<StandingsResponse | null>(null);
  // Form responses by round (prefetched for neighbouring rounds like the matches).
  const [formByRound, setFormByRound] = useState<Record<number, RoundFormResponse>>({});

  useEffect(() => {
    apiFetch<MeResponse>('/api/me')
      .then(me => setCurrentUser(me))
      .catch(() => setCurrentUser(null));
  }, []);

  function getClientUsernameError(value: string): string | null {
    if (!value) return null;
    const result = validateUsernameFormat(value);
    if (!result.ok) return result.error;
    if ((RESERVED_USERNAMES as readonly string[]).includes(result.normalized)) {
      return "That username isn't allowed. Please choose another.";
    }
    return null;
  }

  async function handleChooseUsername(e: React.FormEvent) {
    e.preventDefault();
    const clientErr = getClientUsernameError(usernameInput);
    if (clientErr) { setUsernameError(clientErr); return; }
    setUsernameError(null);
    setUsernameSubmitting(true);
    try {
      const updated = await apiFetch<MeResponse>('/api/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: usernameInput }),
      });
      setCurrentUser(updated);
    } catch (err) {
      setUsernameError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setUsernameSubmitting(false);
    }
  }

  useEffect(() => {
    apiFetch<OpenRoundResponse>('/api/rounds/open', { cache: 'no-cache' })
      .then(info => {
        setSeason(info.season);
        setOpenRound(info.round);
        setCurrentRound(info.currentRound);
        const { round: defaultRound } = computeDisplayRound(info, new Date());
        // Use the original URL round (not the one replaceState may have written) so
        // a stale-while-revalidate second fire still applies the fresh auto-default.
        const urlRound = urlRoundOnMountRef.current;
        const round = urlRound ?? defaultRound;
        if (!urlRound) window.history.replaceState(null, '', `/round/${round}`);
        setDisplayRound(round);
      })
      .catch(err => {
        setError({ round: null, message: err instanceof Error ? err.message : 'Something went wrong' });
      });
  }, []);

  useEffect(() => {
    if (season === null) return;
    let cancelled = false;
    apiFetch<StandingsResponse>(`/api/standings?season=${season}`)
      .then(data => { if (!cancelled) setStandings(data); })
      .catch(() => { if (!cancelled) setStandings(null); });
    return () => { cancelled = true; };
  }, [season]);

  // Load one round's matches into the cache. Only the newest request per round may write.
  const loadMatches = useCallback((round: number) => {
    if (season === null) return;
    const ticket = matchRequests.start(round);
    apiFetch<RoundMatchesResponse>(`/api/rounds/${season}/${round}/matches`)
      .then(data => {
        if (!matchRequests.isLatest(round, ticket)) return;
        setMatchesByRound(prev => ({ ...prev, [round]: data }));
        setError(prev => (prev?.round === round ? null : prev));
      })
      .catch(err => {
        if (!matchRequests.isLatest(round, ticket)) return;
        setError({ round, message: err instanceof Error ? err.message : 'Something went wrong' });
      })
      .finally(() => matchRequests.finish(round, ticket));
  }, [season, matchRequests]);

  // Load one round's form into the cache (once per round; it only changes when results do).
  const loadForm = useCallback((round: number) => {
    if (season === null || openRound === null) return;
    // Rounds after the open round show five "–" boxes: no request needed.
    if (formIsBlank(round, openRound) || formByRound[round] || formRequests.isPending(round)) return;
    const ticket = formRequests.start(round);
    apiFetch<RoundFormResponse>(`/api/rounds/${season}/${round}/form`)
      .then(data => {
        if (formRequests.isLatest(round, ticket)) setFormByRound(prev => ({ ...prev, [round]: data }));
      })
      .catch(() => { /* no form for this round: the cards show five empty boxes */ })
      .finally(() => formRequests.finish(round, ticket));
  }, [season, openRound, formByRound, formRequests]);

  useEffect(() => {
    if (displayRound !== null) loadForm(displayRound);
  }, [displayRound, loadForm]);

  useEffect(() => {
    const onPopState = () => {
      const r = getUrlRound();
      if (r !== null) setDisplayRound(r);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // The selected round: always (re)fetched, even if cached, so lock state and results are
  // current. Cached data shows instantly in the meantime.
  useEffect(() => {
    if (displayRound !== null) loadMatches(displayRound);
    // currentUser: refetch once sign-in is known, so the cards carry the user's predictions.
  }, [displayRound, loadMatches, currentUser]);

  // Once the selected round is on screen, prefetch the rounds either side.
  const selectedLoaded = displayRound !== null && matchesByRound[displayRound] !== undefined;
  useEffect(() => {
    if (!selectedLoaded || displayRound === null) return;
    for (const r of neighbourRounds(displayRound, MAX_ROUND)) {
      if (matchesByRound[r] === undefined && !matchRequests.isPending(r)) loadMatches(r);
      loadForm(r);
    }
    // Re-runs when neighbours land in the cache; they're cached by then, so nothing refetches.
  }, [selectedLoaded, displayRound, matchesByRound, matchRequests, loadMatches, loadForm]);

  const navigate = (round: number) => {
    window.history.pushState(null, '', `/round/${round}`);
    setDisplayRound(round);
  };

  // Update the selected round's cached matches (the only cards on screen).
  function updateRound(round: number | null, fn: (ms: RoundMatchesResponse) => RoundMatchesResponse) {
    if (round === null) return;
    setMatchesByRound(prev => (prev[round] ? { ...prev, [round]: fn(prev[round]) } : prev));
  }

  function handlePredictionSaved(matchId: number, pred: PredictionDto) {
    updateRound(displayRound, ms => ms.map(m => m.id === matchId ? { ...m, prediction: pred } : m));
  }

  // Optimistic banker update. Returns a rollback function.
  function handleBankerChange(newBankerMatchId: number): () => void {
    const round = displayRound;
    const snapshot = round !== null ? matchesByRound[round] : undefined;
    updateRound(round, ms => ms.map(m => ({
      ...m,
      prediction: m.prediction
        ? { ...m.prediction, isBanker: m.id === newBankerMatchId }
        : m.prediction,
    })));
    return () => { if (round !== null && snapshot) setMatchesByRound(prev => ({ ...prev, [round]: snapshot })); };
  }

  const stateOf = (round: number | null): RoundState =>
    openRound === null || round === null ? 'open'
    : round < openRound  ? 'past'
    : round === openRound ? 'open'
    : 'future';

  // Only the selected round's own matches are ever shown. Until they've loaded, the card
  // frames stay mounted with skeleton contents (as many frames as last time, 10 at first).
  const shown = matchesForRound(matchesByRound, displayRound);
  const roundMatches = shown ?? [];
  const isLoadingRound = shown === undefined;
  const shownState = stateOf(displayRound);
  // Frames while loading: as many as a loaded round had (10 in Serie A), so none appear or vanish.
  const frameCount = shown?.length ?? Object.values(matchesByRound)[0]?.length ?? SKELETON_CARDS;
  const shownError = error && (error.round === null || error.round === displayRound) && isLoadingRound
    ? error.message : null;

  const isSignedIn = currentUser !== null && currentUser !== undefined;

  const positionByTeam = useMemo(
    () => new Map((standings?.rows ?? []).map(r => [r.team.id, r.position])),
    [standings],
  );
  const teamMeta = buildTeamMeta({
    round: displayRound,
    openRound,
    currentRound,
    positions: positionByTeam,
    form: (() => {
      const f = displayRound !== null ? formByRound[displayRound] : undefined;
      return f && f.season === season ? f : null;
    })(),
  });

  const predictedCount = roundMatches.filter(m => m.prediction !== null).length;
  const roundPoints = roundMatches.reduce((sum, m) => sum + (m.prediction?.points ?? 0), 0);
  const totalMatches = roundMatches.length;

  // True when the user's 2× match in this round has already kicked off:
  // the banker button on other open cards should be disabled.
  const bankerIsLocked = shownState === 'open' && roundMatches.some(
    m => m.prediction?.isBanker === true && m.isLocked,
  );

  const statusLine = openRound !== null && displayRound !== null
    ? computeRoundStatusLine(displayRound, openRound, roundMatches)
    : null;

  const prevBtn = (className: string, iconSize?: number) => (
    <button
      className={className}
      onClick={() => displayRound && navigate(displayRound - 1)}
      disabled={!displayRound || displayRound <= 1}
      aria-label="Previous round"
    >
      <IconChevronLeft size={iconSize} />
    </button>
  );

  const nextBtn = (className: string, iconSize?: number) => (
    <button
      className={className}
      onClick={() => displayRound && navigate(displayRound + 1)}
      disabled={!displayRound || displayRound >= MAX_ROUND}
      aria-label="Next round"
    >
      <IconChevronRight size={iconSize} />
    </button>
  );

  // The title box is always as wide as "Round 38" (an invisible copy sits in the same grid
  // cell; tabular-nums makes every two-digit round the same width), so the arrows on either
  // side never move when the round changes.
  const roundTitle = (className: string) => (
    <h1 className={`round-title ${className}`}>
      <span className="round-title__sizer" aria-hidden="true">Round {MAX_ROUND}</span>
      <span className="round-title__text">Round {displayRound}</span>
    </h1>
  );

  // Detail after the status word: plain text, or a coloured / linked part.
  const statusDetail = (() => {
    const d = statusLine?.detail;
    if (!d) return null;
    switch (d.kind) {
      case 'banker':
        return bankerIsLocked
          ? 'Your 2× points match is locked in'
          : <>Pick one match for <span className="round-status__banker">2× points</span></>;
      case 'opensAfter':
        return `Predictions open after Round ${d.round}.`;
      case 'played':
        return `${d.played} of ${d.total} matches played`;
      case 'openRound':
        return <span className="round-status__open">Round {d.round} is open</span>;
      case 'jump':
        return (
          <button className="round-sub__jump" onClick={() => navigate(d.round)}>
            Jump to Round {d.round} →
          </button>
        );
    }
  })();

  // Status block below the arrow row (so the arrows never move). Desktop: one line,
  // "Status · detail". Mobile: always two lines (status, then detail), even while loading,
  // so the bar is the same height for every round.
  const roundStatus = (className: string) => (
    <div className={`round-status ${className}`}>
      <span
        className="round-status__word"
        style={statusLine?.status ? { color: `var(--${statusLine.color})` } : undefined}
      >
        {statusLine?.status}
      </span>
      {statusLine?.status && statusDetail && <span className="round-status__sep" aria-hidden="true"> · </span>}
      <span className="round-status__detail">{statusDetail}</span>
    </div>
  );

  return (
    <Layout activePage="fixtures" currentUser={currentUser}>
      {/* ── Round nav bar (mobile, sticky below header) ── */}
      {displayRound !== null && (
        <nav className="round-bar" aria-label="Round">
          <div className="round-bar__row">
            {prevBtn('round-bar__btn')}
            {roundTitle('round-bar__title')}
            {nextBtn('round-bar__btn')}
          </div>
          {roundStatus('round-bar__sub')}
        </nav>
      )}

      {/* ── Username picker banner ── */}
      {isSignedIn && currentUser.username === null && (
        <div className="username-banner">
          <span className="username-banner__label">Choose a username to start predicting:</span>
          <form style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }} onSubmit={handleChooseUsername}>
            <input
              className="fp-input"
              type="text"
              placeholder="e.g. alex123"
              value={usernameInput}
              onChange={e => {
                const v = e.target.value;
                setUsernameInput(v);
                setUsernameError(getClientUsernameError(v));
              }}
              maxLength={20}
            />
            <button className="username-btn" type="submit" disabled={usernameSubmitting || !!getClientUsernameError(usernameInput)}>
              {usernameSubmitting ? 'Saving…' : 'Save'}
            </button>
          </form>
          {usernameError && <span className="username-error">{usernameError}</span>}
        </div>
      )}

      {/* ── Main ── */}
      <main className="fp-main">
        {/* Round row + stats boxes (desktop only) */}
        {displayRound !== null && (
          <div className="round-row">
            <div className="round-row__nav">
              <div className="round-row__left">
                {prevBtn('round-row__btn', 18)}
                {roundTitle('round-row__title')}
                {nextBtn('round-row__btn', 18)}
              </div>
              {roundStatus('round-row__sub')}
            </div>
            {isSignedIn && (
              <div className="stats-boxes">
                <div className="stats-box">
                  <span className="stats-box__label">Predicted</span>
                  <span className="stats-box__value">
                    {isLoadingRound ? <span className="skel skel--stat" /> : <>
                      {predictedCount}{' '}
                      <span className="stats-box__of">of {totalMatches}</span>
                    </>}
                  </span>
                </div>
                <div className="stats-box">
                  <span className="stats-box__label">Round points</span>
                  <span className="stats-box__value">{isLoadingRound ? <span className="skel skel--stat" /> : roundPoints}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Mobile stats card */}
        {isSignedIn && (
          <div className="stats-card">
            <div className="stats-card__group">
              <span className="stats-card__label">Predicted</span>
              <span className="stats-card__value">
                {isLoadingRound ? <span className="skel skel--stat" /> : <>
                  {predictedCount}{' '}
                  <span className="stats-card__of">of {totalMatches}</span>
                </>}
              </span>
            </div>
            <div className="stats-card__group stats-card__group--right">
              <span className="stats-card__label">Round points</span>
              <span className="stats-card__value">{isLoadingRound ? <span className="skel skel--stat" /> : roundPoints}</span>
            </div>
          </div>
        )}

        {/* Serie A table, mobile: compact, between the stats card and the cards */}
        {standings && <StandingsTable data={standings} compact className="only-mobile" />}


        {/* Cards + Serie A table. ≥ 1240px: table in a side panel to the right;
            640–1239px: table below the cards; < 640px: the compact table above is used instead. */}
        <div className="fixtures-grid">
          <div className="fixtures-grid__main">
            {shownError && <p className="status-msg">{shownError}</p>}

            {/* Frames are keyed by position, so they stay mounted from the first-load skeleton
                through every round switch; each card's contents are keyed by match id, so a new
                match never inherits the previous one's editing state. */}
            {!shownError && (
              <div className="cards-area" aria-busy={isLoadingRound}>
                {isLoadingRound
                  ? Array.from({ length: frameCount }, (_, i) => (
                      <CardFrame key={i} banker={false}><SkeletonCardContent /></CardFrame>
                    ))
                  : roundMatches.map((m, i) => (
                      <CardFrame key={i} banker={m.prediction?.isBanker === true}>
                        <MatchCard
                          key={m.id}
                          match={m}
                          teamMeta={teamMeta}
                          season={season}
                          roundState={shownState}
                          currentUser={currentUser}
                          bankerIsLocked={bankerIsLocked}
                          onPredictionSaved={handlePredictionSaved}
                          onBankerChange={handleBankerChange}
                        />
                      </CardFrame>
                    ))}
              </div>
            )}
          </div>

          {standings && (
            <div className="fixtures-grid__aside only-desktop">
              <StandingsTable data={standings} />
            </div>
          )}
        </div>
      </main>
    </Layout>
  );
}
