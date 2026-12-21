import { useEffect, useMemo, useRef, useState } from 'react';
import type { MatchDto, MeResponse, OpenRoundResponse, PredictionDto, RoundFormResponse, RoundMatchesResponse, StandingsResponse } from '@footyprophet/shared';
import { RESERVED_USERNAMES, computeDisplayRound, computeRoundStatusLine, parseKickoff, validateUsernameFormat } from '@footyprophet/shared';
import { apiFetch } from './api';
import Layout from './Layout';
import StandingsTable from './StandingsTable';
import { TeamLabel, type TeamMeta } from './TeamLabel';
import './App.css';

const MAX_ROUND = 38;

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
type TeamMetaLookup = (teamId: number) => TeamMeta;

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
    <article className={`card${isBanker ? ' card--banker' : ''}`}>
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

      {/* Row 2: YOU/FT label row (always hidden on the prediction card) */}
      <div className="card-row-labels" aria-hidden="true" style={{ visibility: 'hidden' }}>
        <div className="card-labels">
          <span className="lbl-spacer" />
          <span className="lbl-col">You</span>
          <span className="lbl-spacer" />
          <span className="lbl-col">FT</span>
        </div>
      </div>

      {/* Row 3: Home team + stepper */}
      <div className="card-row-team">
        <TeamLabel team={homeTeam} meta={teamMeta(homeTeam.id)} />
        <div className="stepper-group">
          <button className="stepper-btn" style={{ visibility: stepVis }} onClick={() => handleGoalChange('home', -1)} aria-label="Fewer home goals">−</button>
          <span className="stepper-val" style={{ color: homeGoals === null ? 'var(--muted)' : 'var(--text)' }}>
            {homeGoals === null ? '–' : homeGoals}
          </span>
          <button className="stepper-btn" style={{ visibility: stepVis }} onClick={() => handleGoalChange('home', 1)} aria-label="More home goals">+</button>
          <span className="ft-val" style={{ visibility: 'hidden' }} aria-hidden="true">0</span>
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
          <span className="ft-val" style={{ visibility: 'hidden' }} aria-hidden="true">0</span>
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
    </article>
  );
}

// ── Fixture card (locked / past / future / signed-out) ───────────────────────
// Same 5-row structure as PredictionCard so all cards have the same height.

function FixtureCard({ match, teamMeta, isSignedIn }: { match: MatchDto; teamMeta: TeamMetaLookup; isSignedIn: boolean }) {
  const { homeTeam, awayTeam } = match;
  const isFinished = match.status === 'finished';
  const isBanker = match.prediction?.isBanker === true;
  const x2Tag = isBanker && match.prediction !== null;

  const ftVis: React.CSSProperties['visibility'] = isFinished ? 'visible' : 'hidden';
  const lblVis: React.CSSProperties['visibility'] = isFinished ? 'visible' : 'hidden';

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
    <article className={`card${isBanker ? ' card--banker' : ''}`}>
      {/* Row 1: kickoff time + pts badge */}
      <div className="card-row-top">
        <span className="card-when">{whenText}</span>
        {ptsInfo && <span className={ptsInfo.cls}>{ptsInfo.text}</span>}
      </div>

      {/* Row 2: YOU/FT label row */}
      <div className="card-row-labels" aria-hidden={!isFinished} style={{ visibility: lblVis }}>
        <div className="card-labels">
          <span className="lbl-spacer" />
          <span className="lbl-col">You</span>
          <span className="lbl-spacer" />
          <span className="lbl-col">FT</span>
        </div>
      </div>

      {/* Row 3: Home team */}
      <div className="card-row-team">
        <TeamLabel team={homeTeam} meta={teamMeta(homeTeam.id)} />
        <div className="stepper-group">
          <button className="stepper-btn" style={{ visibility: 'hidden' }} aria-hidden="true" tabIndex={-1}>−</button>
          <span className="stepper-val" style={{ color: homePickVal !== undefined ? 'var(--text)' : 'var(--muted)' }}>
            {homePickVal !== undefined ? homePickVal : '–'}
          </span>
          <button className="stepper-btn" style={{ visibility: 'hidden' }} aria-hidden="true" tabIndex={-1}>+</button>
          <span className="ft-val" style={{ visibility: ftVis }}>{match.homeScore ?? 0}</span>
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
          <span className="ft-val" style={{ visibility: ftVis }}>{match.awayScore ?? 0}</span>
        </div>
      </div>

      {/* Row 5: Footer status */}
      <div className="card-row-bottom">
        <span className="card-status" style={{ color: footerColor }}>
          {footerText}
          {x2Tag && <> · <span className="x2-tag">2× points</span></>}
        </span>
      </div>
    </article>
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
  const [roundMatches, setRoundMatches] = useState<RoundMatchesResponse>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Serie A table: fetched once per season (it's today's table, whatever round is viewed).
  // Form: fetched per viewed round (results from the 5 rounds before it).
  // If either fails the page still works: that part is simply not shown.
  const [standings, setStandings] = useState<StandingsResponse | null>(null);
  const [roundForm, setRoundForm] = useState<RoundFormResponse | null>(null);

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
        setError(err instanceof Error ? err.message : 'Something went wrong');
        setLoading(false);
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

  useEffect(() => {
    if (season === null || displayRound === null) return;
    let cancelled = false;
    apiFetch<RoundFormResponse>(`/api/rounds/${season}/${displayRound}/form`)
      .then(data => { if (!cancelled) setRoundForm(data); })
      .catch(() => { if (!cancelled) setRoundForm(null); });
    return () => { cancelled = true; };
  }, [season, displayRound]);

  useEffect(() => {
    const onPopState = () => {
      const r = getUrlRound();
      if (r !== null) { setRoundMatches([]); setLoading(true); setDisplayRound(r); }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (season === null || displayRound === null) return;
    let cancelled = false;
    setLoading(true);
    apiFetch<RoundMatchesResponse>(`/api/rounds/${season}/${displayRound}/matches`)
      .then(data => { if (!cancelled) { setRoundMatches(data); setLoading(false); } })
      .catch(err => { if (!cancelled) { setError(err instanceof Error ? err.message : 'Something went wrong'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [season, displayRound, currentUser]);

  const navigate = (round: number) => {
    window.history.pushState(null, '', `/round/${round}`);
    setRoundMatches([]);
    setLoading(true);
    setDisplayRound(round);
  };

  function handlePredictionSaved(matchId: number, pred: PredictionDto) {
    setRoundMatches(prev => prev.map(m => m.id === matchId ? { ...m, prediction: pred } : m));
  }

  // Optimistic banker update. Returns a rollback function.
  function handleBankerChange(newBankerMatchId: number): () => void {
    const snapshot = roundMatches;
    setRoundMatches(prev => prev.map(m => ({
      ...m,
      prediction: m.prediction
        ? { ...m.prediction, isBanker: m.id === newBankerMatchId }
        : m.prediction,
    })));
    return () => setRoundMatches(snapshot);
  }

  const roundState: RoundState =
    openRound === null || displayRound === null ? 'open'
    : displayRound < openRound  ? 'past'
    : displayRound === openRound ? 'open'
    : 'future';

  const isSignedIn = currentUser !== null && currentUser !== undefined;

  // Position is today's table, so it's only meaningful on the current and open rounds.
  const showPosition = displayRound !== null && (displayRound === currentRound || displayRound === openRound);
  const positionByTeam = useMemo(
    () => new Map((standings?.rows ?? []).map(r => [r.team.id, r.position])),
    [standings],
  );
  // Ignore a form response for a different round (the previous one, while the new one loads),
  // so a card never shows another round's form.
  const viewedForm = roundForm && roundForm.season === season && roundForm.round === displayRound
    ? roundForm
    : null;
  const formByTeam = useMemo(
    () => new Map((viewedForm?.teams ?? []).map(t => [t.teamId, t.results])),
    [viewedForm],
  );
  const teamMeta: TeamMetaLookup = (teamId) => ({
    position: showPosition ? positionByTeam.get(teamId) ?? null : null,
    form: viewedForm === null ? undefined          // loading or failed: hide
      : viewedForm.teams === null ? null           // rounds 1–5: "–"
      : formByTeam.get(teamId) ?? undefined,
    fromRound: viewedForm?.fromRound ?? null,
  });

  const predictedCount = roundMatches.filter(m => m.prediction !== null).length;
  const roundPoints = roundMatches.reduce((sum, m) => sum + (m.prediction?.points ?? 0), 0);
  const totalMatches = roundMatches.length;

  // True when the user's 2× match in this round has already kicked off:
  // the banker button on other open cards should be disabled.
  const bankerIsLocked = roundState === 'open' && roundMatches.some(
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

  return (
    <Layout activePage="fixtures" currentUser={currentUser}>
      {/* ── Round nav bar (mobile, sticky below header) ── */}
      {displayRound !== null && (
        <nav className="round-bar" aria-label="Round">
          {prevBtn('round-bar__btn')}
          <div className="round-bar__center">
            <h1 className="round-bar__title">Round {displayRound}</h1>
            {statusLine?.text && (
              <span
                className="round-bar__sub"
                style={{ color: `var(--${statusLine.color})` }}
              >
                {statusLine.text}
                {statusLine.openRoundSuffix && (
                  <> · <span style={{ color: 'var(--accent-text)' }}>{statusLine.openRoundSuffix}</span></>
                )}
                {statusLine.jumpToRound !== null && (
                  <> · <button
                    className="round-sub__jump"
                    onClick={() => navigate(statusLine.jumpToRound!)}
                  >Jump to Round {statusLine.jumpToRound} →</button></>
                )}
              </span>
            )}
          </div>
          {nextBtn('round-bar__btn')}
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
            <div className="round-row__left">
              {prevBtn('round-row__btn', 18)}
              <div className="round-row__title-wrap">
                <h1 className="round-row__title">Round {displayRound}</h1>
                {statusLine?.text && (
                  <span
                    className="round-row__sub"
                    style={{ color: `var(--${statusLine.color})` }}
                  >
                    {statusLine.text}
                    {statusLine.openRoundSuffix && (
                      <> · <span style={{ color: 'var(--accent-text)' }}>{statusLine.openRoundSuffix}</span></>
                    )}
                    {statusLine.jumpToRound !== null && (
                      <> · <button
                        className="round-sub__jump"
                        onClick={() => navigate(statusLine.jumpToRound!)}
                      >Jump to Round {statusLine.jumpToRound} →</button></>
                    )}
                  </span>
                )}
              </div>
              {nextBtn('round-row__btn', 18)}
            </div>
            {isSignedIn && !loading && (
              <div className="stats-boxes">
                <div className="stats-box">
                  <span className="stats-box__label">Predicted</span>
                  <span className="stats-box__value">
                    {predictedCount}{' '}
                    <span className="stats-box__of">of {totalMatches}</span>
                  </span>
                </div>
                <div className="stats-box">
                  <span className="stats-box__label">Round points</span>
                  <span className="stats-box__value">{roundPoints}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Mobile stats card */}
        {isSignedIn && !loading && (
          <div className="stats-card">
            <div className="stats-card__group">
              <span className="stats-card__label">Predicted</span>
              <span className="stats-card__value">
                {predictedCount}{' '}
                <span className="stats-card__of">of {totalMatches}</span>
              </span>
            </div>
            <div className="stats-card__group stats-card__group--right">
              <span className="stats-card__label">Round points</span>
              <span className="stats-card__value">{roundPoints}</span>
            </div>
          </div>
        )}

        {/* Serie A table, mobile: compact, between stats and the 2× hint */}
        {standings && <StandingsTable data={standings} compact className="only-mobile" />}

        {/* Hint row — open round (signed-in with username) or future round */}
        {!loading && (
          roundState === 'open' && isSignedIn && currentUser.username !== null
            ? <p className="hint-text">
                {bankerIsLocked
                  ? 'Your 2× points match is locked in for this round.'
                  : <>Pick one match per round for <span className="hint-text__banker">2× points</span>.</>
                }
              </p>
            : roundState === 'future' && displayRound !== null
              ? <p className="hint-text">
                  Predictions for this round open after Round {displayRound - 1}.
                </p>
              : null
        )}

        {/* Cards + Serie A table. ≥ 1240px: table in a side panel to the right;
            640–1239px: table below the cards; < 640px: the compact table above is used instead. */}
        <div className="fixtures-grid">
          <div className="fixtures-grid__main">
            {loading && <p className="status-msg">Loading…</p>}
            {error && <p className="status-msg">{error}</p>}

            {!loading && !error && (
              <div className="cards-area">
                {roundMatches.map(m => (
                  <MatchCard
                    key={m.id}
                    match={m}
                    teamMeta={teamMeta}
                    season={season}
                    roundState={roundState}
                    currentUser={currentUser}
                    bankerIsLocked={bankerIsLocked}
                    onPredictionSaved={handlePredictionSaved}
                    onBankerChange={handleBankerChange}
                  />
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
