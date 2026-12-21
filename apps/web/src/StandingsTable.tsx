// Serie A table. Two variants from the FixturesFull mockups:
//  - full (desktop side panel): all 20 teams, full short names
//  - compact (mobile): 3-letter codes, narrower columns, top 5 with a show-all toggle
import { useId, useState } from 'react';
import type { StandingsResponse } from '@footyprophet/shared';
import { formatSeasonLabel, teamCode } from '@footyprophet/shared';
import './StandingsTable.css';

const COMPACT_TOP = 5;

function formatGoalDifference(gd: number): string {
  return gd > 0 ? `+${gd}` : String(gd);
}

interface StandingsTableProps {
  data: StandingsResponse;
  compact?: boolean;
  className?: string;
}

export default function StandingsTable({ data, compact = false, className = '' }: StandingsTableProps) {
  const [showAll, setShowAll] = useState(false);
  const tableId = useId();
  const headingId = useId();

  const rows = compact && !showAll ? data.rows.slice(0, COMPACT_TOP) : data.rows;
  const canToggle = compact && data.rows.length > COMPACT_TOP;

  return (
    <section
      className={`standings${compact ? ' standings--compact' : ''} ${className}`}
      aria-labelledby={headingId}
    >
      <div className="standings__head">
        <h2 className="standings__title" id={headingId}>Serie A table</h2>
        <span className="standings__season">{formatSeasonLabel(data.season)}</span>
      </div>

      {data.rows.length === 0 ? (
        <p className="standings__empty">The table appears after the first matches are played.</p>
      ) : (
        <table className="standings__table" id={tableId}>
          <colgroup>
            <col className="standings__col-pos" />
            <col />
            {Array.from({ length: 6 }, (_, i) => <col key={i} className="standings__col-num" />)}
            <col className="standings__col-gd" />
            <col className="standings__col-pts" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="standings__th--left"><abbr title="Position">#</abbr></th>
              <th scope="col" className="standings__th--left">Team</th>
              <th scope="col"><abbr title="Played">P</abbr></th>
              <th scope="col"><abbr title="Won">W</abbr></th>
              <th scope="col"><abbr title="Drawn">D</abbr></th>
              <th scope="col"><abbr title="Lost">L</abbr></th>
              <th scope="col"><abbr title="Goals for">GF</abbr></th>
              <th scope="col"><abbr title="Goals against">GA</abbr></th>
              <th scope="col"><abbr title="Goal difference">GD</abbr></th>
              <th scope="col" className="standings__th--right"><abbr title="Points">Pts</abbr></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.team.id}>
                <td className="standings__pos">{r.position}</td>
                <th scope="row" className="standings__team">
                  <span className="standings__team-inner">
                    <span className="standings__crest" aria-hidden="true">
                      {r.team.crestUrl && <img src={r.team.crestUrl} alt="" />}
                    </span>
                    {compact
                      ? <abbr className="standings__name" title={r.team.shortName}>{teamCode(r.team)}</abbr>
                      : <span className="standings__name">{r.team.shortName}</span>}
                  </span>
                </th>
                <td>{r.played}</td>
                <td>{r.won}</td>
                <td>{r.drawn}</td>
                <td>{r.lost}</td>
                <td>{r.goalsFor}</td>
                <td>{r.goalsAgainst}</td>
                <td>{formatGoalDifference(r.goalDifference)}</td>
                <td className="standings__pts">{r.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {canToggle && (
        <button
          type="button"
          className="standings__toggle"
          aria-expanded={showAll}
          aria-controls={tableId}
          onClick={() => setShowAll(v => !v)}
        >
          {showAll ? 'Show top 5' : 'Show full table'}
        </button>
      )}
    </section>
  );
}
