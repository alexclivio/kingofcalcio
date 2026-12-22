import { useEffect, useRef, useState } from 'react';
import type {
  LeaderboardEntry,
  LeaderboardResponse,
  MeResponse,
  OpenRoundResponse,
} from '@footyprophet/shared';
import { computeDisplayRound, parseKickoff } from '@footyprophet/shared';
import { apiFetch } from './api';
import { KitAvatar } from './KitAvatar';
import { RankBadge } from './RankBadge';
import Layout from './Layout';
import './Leaderboard.css';

type Tab = 'round' | 'season';

const MAX_ROUND = 38;
const POLL_INTERVAL_MS = 60_000;

function getTabFromUrl(): Tab {
  return window.location.pathname.startsWith('/leaderboard/season') ? 'season' : 'round';
}

function getRoundFromUrl(): number | null {
  const m = window.location.pathname.match(/^\/leaderboard\/round\/(\d+)$/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return n >= 1 && n <= MAX_ROUND ? n : null;
}

// ── SVG icons ────────────────────────────────────────────────────────────────

function IconChevronDown() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 9l6 6 6-6"/>
    </svg>
  );
}

function IconCheck() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12"/>
    </svg>
  );
}

// ── Round picker dropdown ────────────────────────────────────────────────────

function RoundPicker({
  round,
  maxListedRound,
  onSelect,
}: {
  round: number;
  /** Highest round to show in the menu (= open round). Lists 1..maxListedRound newest-first. */
  maxListedRound: number;
  onSelect: (r: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef   = useRef<HTMLButtonElement>(null);
  const itemRefs     = useRef<(HTMLButtonElement | null)[]>([]);

  // Open round + all started rounds, newest first (open round is at the top when it hasn't started yet)
  const rounds = Array.from({ length: maxListedRound }, (_, i) => maxListedRound - i);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  // On open: focus + scroll the selected item into view
  useEffect(() => {
    if (!open) return;
    const idx = rounds.indexOf(round);
    const target = idx >= 0 ? idx : 0;
    requestAnimationFrame(() => {
      const el = itemRefs.current[target];
      el?.scrollIntoView({ block: 'nearest' });
      el?.focus();
    });
  }, [open]);

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const focused = itemRefs.current.indexOf(document.activeElement as HTMLButtonElement);
      const next = Math.min(focused + 1, rounds.length - 1);
      const el = itemRefs.current[next];
      el?.focus();
      el?.scrollIntoView({ block: 'nearest' });
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const focused = itemRefs.current.indexOf(document.activeElement as HTMLButtonElement);
      const next = Math.max(focused - 1, 0);
      const el = itemRefs.current[next];
      el?.focus();
      el?.scrollIntoView({ block: 'nearest' });
    }
  }

  return (
    <div ref={containerRef} className="lb-picker" onKeyDown={handleKeyDown}>
      <button
        ref={triggerRef}
        className="lb-picker__btn"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        Round {round}
        <IconChevronDown />
      </button>
      {open && (
        <ul className="lb-picker__menu" role="listbox" aria-label="Select round">
          {rounds.map((r, i) => (
            <li key={r} role="option" aria-selected={r === round}>
              <button
                ref={el => { itemRefs.current[i] = el; }}
                className={`lb-picker__item${r === round ? ' lb-picker__item--active' : ''}`}
                onClick={() => { onSelect(r); setOpen(false); triggerRef.current?.focus(); }}
                tabIndex={-1}
              >
                <span className="lb-picker__item-icon">
                  {r === round && <IconCheck />}
                </span>
                Round {r}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Leaderboard table ────────────────────────────────────────────────────────

function LeaderboardTable({
  rows,
  ownRow,
  tab,
}: {
  rows: LeaderboardEntry[];
  ownRow: LeaderboardEntry | null;
  tab: Tab;
}) {
  const isOwnInRows = ownRow && rows.some(r => r.isOwnRow);

  return (
    <div className="lb-table-wrap">
      <div role="table" aria-label={tab === 'round' ? 'Round standings' : 'Season standings'} className="lb-table">
        {/* Header */}
        <div role="row" className="lb-table__header">
          <span role="columnheader" className="lb-col--rank">#</span>
          <span role="columnheader" className="lb-col--player">Player</span>
          <span role="columnheader" className="lb-col--results">Results</span>
          <span role="columnheader" className="lb-col--exact">Exact</span>
          <span role="columnheader" className="lb-col--pts">Pts</span>
        </div>

        {/* Rows */}
        {rows.map((r, i) => (
          <div
            key={i}
            role="row"
            className={`lb-table__row${r.isOwnRow ? ' lb-table__row--own' : ''}`}
          >
            <span role="cell" className="lb-col--rank lb-rank">{tab === 'season' ? <RankBadge rank={r.rank} /> : r.rank}</span>
            <span role="cell" className="lb-col--player lb-player">
              <KitAvatar userId={r.userId} username={r.username} size={24} kitPattern={r.kitPattern} kitPrimary={r.kitPrimary} kitSecondary={r.kitSecondary} kitText={r.kitText} />
              <span>{r.isOwnRow ? `You · @${r.username}` : `@${r.username}`}</span>
            </span>
            <span role="cell" className="lb-col--results lb-muted">{r.outcomeCount}</span>
            <span role="cell" className="lb-col--exact lb-muted">{r.exactCount}</span>
            <span role="cell" className="lb-col--pts lb-pts">{r.points}</span>
          </div>
        ))}

        {rows.length === 0 && (
          <div className="lb-empty">No predictions scored yet</div>
        )}

        {/* ⋯ separator + pinned own row when user is outside the visible list */}
        {ownRow && !isOwnInRows && (
          <>
            <div role="presentation" className="lb-ellipsis-row" aria-hidden="true">⋯</div>
            <div role="row" aria-label="Your position" className="lb-table__row lb-table__row--own lb-table__row--pinned-desktop">
              <span role="cell" className="lb-col--rank lb-rank">{tab === 'season' ? <RankBadge rank={ownRow.rank} /> : ownRow.rank}</span>
              <span role="cell" className="lb-col--player lb-player">
                <KitAvatar userId={ownRow.userId} username={ownRow.username} size={24} kitPattern={ownRow.kitPattern} kitPrimary={ownRow.kitPrimary} kitSecondary={ownRow.kitSecondary} kitText={ownRow.kitText} />
                <span>You · @{ownRow.username}</span>
              </span>
              <span role="cell" className="lb-col--results lb-muted">{ownRow.outcomeCount}</span>
              <span role="cell" className="lb-col--exact lb-muted">{ownRow.exactCount}</span>
              <span role="cell" className="lb-col--pts lb-pts">{ownRow.points}</span>
            </div>
          </>
        )}
      </div>
      <p className="lb-tiebreak-note">Ties: most exact scores, then most correct results.</p>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function Leaderboard() {
  const [tab, setTab] = useState<Tab>(getTabFromUrl());
  const [currentUser, setCurrentUser] = useState<MeResponse | null | undefined>(undefined);

  // Season / round meta
  const [season, setSeason] = useState<number | null>(null);
  const [currentRound, setCurrentRound] = useState<number | null>(null);
  const [openRound, setOpenRound] = useState<number | null>(null);
  const [selectedRound, setSelectedRound] = useState<number | null>(getRoundFromUrl());
  // Tracks the last auto-computed default so a stale-data second load can update it
  const autoDefaultRoundRef = useRef<number | null>(null);

  // Leaderboard data
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Poll flag: round is "in progress" when it has at least one finished match
  const isRoundInProgress =
    tab === 'round' &&
    data?.meta.playedMatches !== undefined &&
    data.meta.playedMatches > 0 &&
    data.meta.playedMatches < (data.meta.totalMatches ?? 10);

  // ── Auth & round init ────────────────────────────────────────────────────────

  useEffect(() => {
    apiFetch<MeResponse>('/api/me')
      .then(me => setCurrentUser(me))
      .catch(() => setCurrentUser(null));
  }, []);

  useEffect(() => {
    // Get current round from API (round board defaults to current round per CLAUDE.md)
    apiFetch<OpenRoundResponse>('/api/rounds/open', { cache: 'no-cache' })
      .then(info => {
        setSeason(info.season);
        setCurrentRound(info.currentRound);
        setOpenRound(info.round);
        const { round: defaultRound } = computeDisplayRound(info, new Date());
        const prevAutoDefault = autoDefaultRoundRef.current;
        autoDefaultRoundRef.current = defaultRound;
        // If the user hasn't picked a round (or is still on the prev auto-default),
        // update to the freshly computed default. This handles stale-while-revalidate.
        setSelectedRound(prev => {
          if (prev === null || prev === prevAutoDefault) return defaultRound;
          if (prev > MAX_ROUND) return defaultRound;
          return prev;
        });
      })
      .catch(() => {/* keep defaults */});
  }, []);

  // ── Fetch leaderboard ────────────────────────────────────────────────────────

  async function fetchData(s: number, t: Tab, r: number) {
    setLoading(true);
    setError(null);
    try {
      if (t === 'season') {
        const res = await apiFetch<LeaderboardResponse>(`/api/leaderboard/season?season=${s}`);
        setData(res);
      } else {
        const res = await apiFetch<LeaderboardResponse>(`/api/leaderboard/round?season=${s}&round=${r}`);
        setData(res);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (season === null || selectedRound === null) return;
    // Future rounds (beyond open) have no predictions → skip fetch, show placeholder
    if (openRound !== null && selectedRound > openRound) {
      setData(null);
      setLoading(false);
      setError(null);
      return;
    }
    void fetchData(season, tab, selectedRound);
  }, [season, tab, selectedRound, currentUser, openRound]);

  // Poll every 60s while round is in progress
  useEffect(() => {
    if (!isRoundInProgress || season === null || selectedRound === null) return;
    const id = setInterval(() => {
      void fetchData(season, tab, selectedRound);
    }, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [isRoundInProgress, season, tab, selectedRound]);

  // ── Tab / round navigation ───────────────────────────────────────────────────

  function switchTab(t: Tab) {
    setTab(t);
    const path = t === 'season' ? '/leaderboard/season' : `/leaderboard/round/${selectedRound ?? currentRound ?? 1}`;
    window.history.pushState(null, '', path);
  }

  function selectRound(r: number) {
    autoDefaultRoundRef.current = null; // user is driving; don't auto-override
    setSelectedRound(r);
    window.history.pushState(null, '', `/leaderboard/round/${r}`);
  }

  // ── Derived display ──────────────────────────────────────────────────────────

  const isSignedIn = currentUser !== null && currentUser !== undefined;

  const rows = data?.rows ?? [];
  const ownRow = data?.ownRow ?? null;
  const isOwnInRows = ownRow !== null && rows.some(r => r.isOwnRow);
  const totalPlayers = data?.meta.totalPlayers ?? 0;
  const playedMatches = data?.meta.playedMatches;
  const totalMatches  = data?.meta.totalMatches;
  const completedRounds = data?.meta.completedRounds;
  const bankerMatch = data?.meta.bankerMatch;
  const bestRound = data?.meta.bestRound;

  const p = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;
  const metaText = tab === 'round'
    ? (playedMatches !== undefined && totalMatches !== undefined
        ? `${playedMatches} of ${totalMatches} played`
        : '')
    : (completedRounds !== undefined && completedRounds > 0 && totalPlayers > 0
        ? `After ${p(completedRounds, 'round')} · ${p(totalPlayers, 'player')}`
        : totalPlayers > 0 ? p(totalPlayers, 'player') : '');

  const displaySeason = data?.meta.season ?? season;
  const seasonLabel = displaySeason ? `${displaySeason}/${String(displaySeason + 1).slice(2)}` : '—';

  return (
    <Layout activePage="leaderboard" currentUser={currentUser}>
      {/* ── Mobile header panel (title + tabs + picker) ── */}
      <div className="lb-panel lb-panel--mobile">
        <h1 className="lb-title">Leaderboard</h1>

        <div role="tablist" aria-label="Leaderboard" className="lb-tabs">
          <button
            role="tab" aria-selected={tab === 'round'}
            className={`lb-tab${tab === 'round' ? ' lb-tab--active' : ''}`}
            onClick={() => switchTab('round')}
          >Round</button>
          <button
            role="tab" aria-selected={tab === 'season'}
            className={`lb-tab${tab === 'season' ? ' lb-tab--active' : ''}`}
            onClick={() => switchTab('season')}
          >Season</button>
        </div>

        <div className="lb-picker-row">
          {tab === 'round' && selectedRound !== null ? (
            <RoundPicker round={selectedRound} maxListedRound={MAX_ROUND} onSelect={selectRound} />
          ) : (
            <button className="lb-picker__btn" disabled>{seasonLabel}</button>
          )}
          <span className="lb-meta-text">{metaText}</span>
        </div>
      </div>

      {/* ── Main ── */}
      <main className="lb-main">
        {/* Desktop: title + tabs + picker row */}
        <div className="lb-controls lb-controls--desktop">
          <h1 className="lb-title">Leaderboard</h1>
          <div className="lb-controls__right">
            <div role="tablist" aria-label="Leaderboard" className="lb-tabs">
              <button
                role="tab" aria-selected={tab === 'round'}
                className={`lb-tab${tab === 'round' ? ' lb-tab--active' : ''}`}
                onClick={() => switchTab('round')}
              >Round</button>
              <button
                role="tab" aria-selected={tab === 'season'}
                className={`lb-tab${tab === 'season' ? ' lb-tab--active' : ''}`}
                onClick={() => switchTab('season')}
              >Season</button>
            </div>
            {tab === 'round' && selectedRound !== null ? (
              <RoundPicker round={selectedRound} maxListedRound={MAX_ROUND} onSelect={selectRound} />
            ) : (
              <button className="lb-picker__btn lb-picker__btn--disabled">{seasonLabel}</button>
            )}
          </div>
        </div>

        {/* Two-column layout on desktop */}
        <div className="lb-layout">
          {/* Table column */}
          <div className="lb-table-col">
            <div className="lb-card">
              <div className="lb-card__header">
                <h2 className="lb-card__title">
                  {tab === 'round' ? `Round ${selectedRound ?? '—'} standings` : 'Season standings'}
                </h2>
                <span className="lb-card__meta">
                  {tab === 'round' && playedMatches !== undefined && totalMatches !== undefined
                    ? `${playedMatches} of ${totalMatches} played · updates as matches finish`
                    : tab === 'season' && completedRounds !== undefined && completedRounds > 0 && totalPlayers > 0
                      ? `After ${p(completedRounds, 'round')} · ${p(totalPlayers, 'player')}`
                      : tab === 'season' && totalPlayers > 0
                        ? p(totalPlayers, 'player')
                        : ''}
                </span>
              </div>

              {openRound !== null && selectedRound !== null && selectedRound > openRound ? (
                <p className="lb-status">Round {selectedRound} hasn't started yet.</p>
              ) : loading ? (
                <p className="lb-status">Loading…</p>
              ) : error ? (
                <p className="lb-status lb-status--error">{error}</p>
              ) : (
                <LeaderboardTable rows={rows} ownRow={ownRow} tab={tab} />
              )}
            </div>
          </div>

          {/* Aside column (desktop only) */}
          {isSignedIn && (
            <aside className="lb-aside">
              <div className="lb-card lb-aside__card">
                <h2 className="lb-card__title">
                  {tab === 'round' ? 'Your round' : 'Your season'}
                </h2>
                <div className="lb-aside__stats">
                  <div>
                    <span className="lb-aside__label">Rank</span>
                    <span className="lb-aside__value">{ownRow?.rank ?? '—'}</span>
                  </div>
                  <div>
                    <span className="lb-aside__label">Points</span>
                    <span className="lb-aside__value">{ownRow?.points ?? 0}</span>
                  </div>
                </div>
                {ownRow && tab === 'round' && (() => {
                  const matchesLeft = (totalMatches ?? 0) - (playedMatches ?? 0);
                  let desc = '';
                  if (matchesLeft === 0) {
                    desc = 'Round complete.';
                  } else {
                    desc = `${matchesLeft} match${matchesLeft === 1 ? '' : 'es'} still to play.`;
                    if (bankerMatch === null) {
                      desc += " You haven't picked your 2× points match yet.";
                    } else if (bankerMatch && !bankerMatch.isLocked) {
                      const day = parseKickoff(bankerMatch.kickoffAt).toLocaleDateString('en-US', { weekday: 'long' });
                      desc += ` Your 2× points match, ${bankerMatch.homeTeam} v ${bankerMatch.awayTeam}, kicks off ${day}.`;
                    }
                  }
                  return <p className="lb-aside__desc">{desc}</p>;
                })()}
                {ownRow && tab === 'season' && (() => {
                  const firstPts = rows[0]?.points ?? 0;
                  const myPts = ownRow.points;
                  const behind = firstPts - myPts;
                  let desc = ownRow.rank === 1 ? "You're 1st." : `${behind} point${behind === 1 ? '' : 's'} behind 1st.`;
                  if (bestRound) {
                    desc += ` Best round: Round ${bestRound.round}, ${p(bestRound.points, 'point')}.`;
                  }
                  return <p className="lb-aside__desc">{desc}</p>;
                })()}
                <a href={tab === 'round'
                    ? `/round/${selectedRound ?? currentRound ?? 1}`
                    : '/fixtures'}
                  className="lb-aside__link"
                >
                  View my predictions
                </a>
              </div>
              <div className="lb-card lb-aside__card">
                <h2 className="lb-card__title">Scoring</h2>
                <p className="lb-scoring-text">
                  Correct result: 1 pt<br />
                  Exact score: 3 pts<br />
                  2× points match: doubled<br />
                  Each match locks at kickoff.
                </p>
              </div>
            </aside>
          )}
        </div>
      </main>

      {/* ── Mobile pinned own row: only when user is outside the visible list ── */}
      {isSignedIn && ownRow && !isOwnInRows && (
        <div role="row" aria-label="Your position" className="lb-own-row-mobile">
          <span className="lb-col--rank lb-rank">{tab === 'season' ? <RankBadge rank={ownRow.rank} /> : ownRow.rank}</span>
          <span className="lb-col--player lb-player">
            <KitAvatar userId={ownRow.userId} username={ownRow.username} size={24} kitPattern={ownRow.kitPattern} kitPrimary={ownRow.kitPrimary} kitSecondary={ownRow.kitSecondary} kitText={ownRow.kitText} />
            <span>You · @{ownRow.username}</span>
          </span>
          <span className="lb-col--exact lb-muted">{ownRow.exactCount}</span>
          <span className="lb-col--pts lb-pts">{ownRow.points}</span>
        </div>
      )}
    </Layout>
  );
}
