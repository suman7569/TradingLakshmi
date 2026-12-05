import {
  createAnalyticsSummary,
  ANALYTICS_CONFIG,
  type ChainSnapshot,
  type ChainRow,
} from '@ocl/analytics';
import { scaleBand, scaleLinear } from '@visx/scale';
import { Bar } from '@visx/shape';
import { useEffect, useMemo, useState } from 'react';
import { createLogger } from '@ocl/shared';
import {
  buildAIContext,
  type AIContext,
  type AIContextFreshness,
  type AIContextMarketStatus,
} from '../../core/ai/aiContext';
import type { AiExplainRequest } from '../ai/AiPanel';
import type { InstrumentQuote, OptionContract } from '../../core/market/optionChain';
import { openAppDb, type OiSnapshotRecord } from '../../core/idb/appDb';

const logger = createLogger({ scope: 'sidepanel:analytics' });

interface AnalyticsPanelProps {
  underlying: string;
  underlyingExchange: 'NSE' | 'BSE';
  expiry: string;
  oiUnit: 'UNITS' | 'CONTRACTS';
  contracts: readonly OptionContract[];
  quotes: Readonly<Record<number, InstrumentQuote>>;
  spot: number | null;
  asOf: number;
  freshness: AIContextFreshness;
  marketStatus: AIContextMarketStatus;
  excludeRawPrices: boolean;
  onAiContext?: ((context: AIContext) => void) | undefined;
  onExplain?: ((request: AiExplainRequest) => void) | undefined;
}

function asOfText(epochMs: number): string {
  return new Date(epochMs).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
}

function priceToPaise(price: number | null | undefined): number | null {
  return price === null || price === undefined ? null : Math.round(price * 100);
}

function buildChainSnapshot(props: AnalyticsPanelProps): ChainSnapshot {
  const grouped = new Map<number, { ce: OptionContract | null; pe: OptionContract | null }>();
  for (const contract of props.contracts) {
    const pair = grouped.get(contract.strike) ?? { ce: null, pe: null };
    if (contract.side === 'CE') pair.ce = contract;
    else pair.pe = contract;
    grouped.set(contract.strike, pair);
  }

  const rows: ChainRow[] = [...grouped.entries()]
    .sort(([left], [right]) => left - right)
    .map(([strike, pair]) => ({
      strike,
      ce:
        pair.ce === null
          ? null
          : {
              oi: props.quotes[pair.ce.instrumentToken]?.oi ?? null,
              volume: props.quotes[pair.ce.instrumentToken]?.volume ?? null,
              ltp: priceToPaise(props.quotes[pair.ce.instrumentToken]?.ltp),
              prevClose: null,
              prevOi: null,
              prevOiSource: 'UNAVAILABLE',
              lotSize: pair.ce.lotSize ?? 1,
            },
      pe:
        pair.pe === null
          ? null
          : {
              oi: props.quotes[pair.pe.instrumentToken]?.oi ?? null,
              volume: props.quotes[pair.pe.instrumentToken]?.volume ?? null,
              ltp: priceToPaise(props.quotes[pair.pe.instrumentToken]?.ltp),
              prevClose: null,
              prevOi: null,
              prevOiSource: 'UNAVAILABLE',
              lotSize: pair.pe.lotSize ?? 1,
            },
    }));

  return {
    underlying: `${props.underlyingExchange}:${props.underlying}`,
    expiry: props.expiry,
    asOf: new Date(props.asOf).toISOString(),
    spot: props.spot === null ? null : Math.round(props.spot * 100),
    oiUnit: props.oiUnit,
    rows,
  };
}

function MetricCard({
  title,
  formula,
  formulaId,
  children,
  asOf,
  onExplain,
}: {
  title: string;
  formula: string;
  formulaId: string;
  children: React.ReactNode;
  asOf: number;
  onExplain: (() => void) | undefined;
}) {
  return (
    <section className="analytics-card" aria-label={title}>
      <div className="analytics-card-title">
        <h3>{title}</h3>
        <a href={`#${formulaId}`}>How is this calculated?</a>
        {onExplain === undefined ? null : (
          <button
            type="button"
            className="button"
            aria-label={`Explain ${title}`}
            onClick={onExplain}
          >
            Explain
          </button>
        )}
      </div>
      {children}
      <p className="data-asof">
        <span>Data as of</span> {asOfText(asOf)}
      </p>
      <span id={formulaId} className="formula-reference">
        <strong>Formula:</strong> {formula}
      </span>
    </section>
  );
}

function OiStrikeChart({ snapshot, asOf }: { snapshot: ChainSnapshot; asOf: number }) {
  const width = 340;
  const height = 180;
  const margin = { left: 36, right: 8, top: 12, bottom: 32 };
  const x = scaleBand({
    domain: snapshot.rows.map((row) => String(row.strike)),
    range: [margin.left, width - margin.right],
    padding: 0.2,
  });
  const maximum = snapshot.rows.reduce(
    (result, row) => Math.max(result, row.ce?.oi ?? 0, row.pe?.oi ?? 0),
    0,
  );
  const y = scaleLinear({
    domain: [0, Math.max(1, maximum)],
    range: [height - margin.bottom, margin.top],
  });

  return (
    <figure className="chart" aria-label="OI by strike chart">
      <figcaption>OI by strike · {asOfText(asOf)}</figcaption>
      <svg
        role="img"
        aria-label="Call and put open interest by strike"
        viewBox={`0 0 ${String(width)} ${String(height)}`}
      >
        {snapshot.rows.map((row) => {
          const label = String(row.strike);
          const band = x(label);
          const bandWidth = x.bandwidth();
          const ce = row.ce?.oi ?? 0;
          const pe = row.pe?.oi ?? 0;
          const barWidth = bandWidth / 2;
          return (
            <g key={label}>
              <Bar
                x={band}
                y={y(ce)}
                width={barWidth}
                height={height - margin.bottom - y(ce)}
                fill="var(--up)"
              />
              <Bar
                x={(band ?? 0) + barWidth}
                y={y(pe)}
                width={barWidth}
                height={height - margin.bottom - y(pe)}
                fill="var(--down)"
              />
              {snapshot.rows.length <= 12 ? (
                <text
                  x={(band ?? 0) + bandWidth / 2}
                  y={height - 10}
                  textAnchor="middle"
                  fontSize="9"
                >
                  {row.strike}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <details>
        <summary>View OI as table</summary>
        <table>
          <thead>
            <tr>
              <th>Strike</th>
              <th>CE OI</th>
              <th>PE OI</th>
            </tr>
          </thead>
          <tbody>
            {snapshot.rows.map((row) => (
              <tr key={row.strike}>
                <th>{row.strike}</th>
                <td>{row.ce?.oi?.toLocaleString('en-IN') ?? 'n/a'}</td>
                <td>{row.pe?.oi?.toLocaleString('en-IN') ?? 'n/a'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

function OiChangeChart({
  baseline,
  latest,
}: {
  baseline: OiSnapshotRecord | null;
  latest: OiSnapshotRecord | null;
}) {
  if (baseline === null || latest === null) {
    return (
      <figure className="chart" aria-label="OI change chart">
        <figcaption>OI change · not enough snapshots</figcaption>
        <p className="muted">At least two saved snapshots are required.</p>
      </figure>
    );
  }
  const width = 340;
  const height = 180;
  const latestByStrike = new Map(
    Array.from(latest.strikes).map((strike, index) => [strike, index]),
  );
  const points = Array.from(baseline.strikes)
    .map((strike, baselineIndex) => {
      const latestIndex = latestByStrike.get(strike);
      if (latestIndex === undefined) return null;
      return {
        strike,
        ce: (latest.ceOi[latestIndex] ?? 0) - (baseline.ceOi[baselineIndex] ?? 0),
        pe: (latest.peOi[latestIndex] ?? 0) - (baseline.peOi[baselineIndex] ?? 0),
      };
    })
    .filter((point): point is { strike: number; ce: number; pe: number } => point !== null);
  const maximum = points.reduce(
    (value, point) => Math.max(value, Math.abs(point.ce), Math.abs(point.pe)),
    1,
  );
  const y = scaleLinear({ domain: [-maximum, maximum], range: [height - 24, 12] });
  const x = scaleBand({
    domain: points.map((point) => String(point.strike)),
    range: [36, width - 8],
    padding: 0.25,
  });

  return (
    <figure className="chart" aria-label="OI change chart">
      <figcaption>OI change · {asOfText(latest.ts)}</figcaption>
      <svg
        role="img"
        aria-label="Call and put OI change by strike"
        viewBox={`0 0 ${String(width)} ${String(height)}`}
      >
        {points.map((point) => {
          const band = x(String(point.strike)) ?? 0;
          const barWidth = x.bandwidth() / 2;
          const ceY = point.ce >= 0 ? y(point.ce) : y(0);
          const ceHeight = Math.abs(y(point.ce) - y(0));
          const peY = point.pe >= 0 ? y(point.pe) : y(0);
          const peHeight = Math.abs(y(point.pe) - y(0));
          return (
            <g key={point.strike}>
              <Bar x={band} y={ceY} width={barWidth} height={ceHeight} fill="var(--up)" />
              <Bar
                x={band + barWidth}
                y={peY}
                width={barWidth}
                height={peHeight}
                fill="var(--down)"
              />
            </g>
          );
        })}
      </svg>
      <details>
        <summary>View OI change as table</summary>
        <table>
          <thead>
            <tr>
              <th>Strike</th>
              <th>CE change</th>
              <th>PE change</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.strike}>
                <th>{point.strike}</th>
                <td>
                  {point.ce >= 0 ? '+' : '−'}
                  {Math.abs(point.ce).toLocaleString('en-IN')}
                </td>
                <td>
                  {point.pe >= 0 ? '+' : '−'}
                  {Math.abs(point.pe).toLocaleString('en-IN')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

function IntradayOiTrend({ snapshots }: { snapshots: readonly OiSnapshotRecord[] }) {
  const points = snapshots.map((snapshot) => {
    let ce = 0;
    let pe = 0;
    for (let index = 0; index < snapshot.strikes.length; index++) {
      ce += snapshot.ceOi[index] ?? 0;
      pe += snapshot.peOi[index] ?? 0;
    }
    return { ts: snapshot.ts, ce, pe, pcr: ce === 0 ? null : pe / ce };
  });
  if (points.length < 2) {
    return (
      <figure className="chart" aria-label="Intraday OI trend chart">
        <figcaption>Intraday OI trend · not enough snapshots</figcaption>
        <p className="muted">At least two saved snapshots are required.</p>
      </figure>
    );
  }
  const latest = points.at(-1);
  const width = 340;
  const height = 180;
  const times = points.map((point) => point.ts);
  const oiMaximum = Math.max(1, ...points.flatMap((point) => [point.ce, point.pe]));
  const x = scaleLinear({
    domain: [Math.min(...times), Math.max(...times)],
    range: [36, width - 8],
  });
  const y = scaleLinear({ domain: [0, oiMaximum], range: [height - 24, 12] });

  return (
    <figure className="chart" aria-label="Intraday OI trend chart">
      <figcaption>Intraday OI trend · {latest === undefined ? '' : asOfText(latest.ts)}</figcaption>
      <svg
        role="img"
        aria-label="Intraday call and put OI totals"
        viewBox={`0 0 ${String(width)} ${String(height)}`}
      >
        {points.map((point, index) => {
          if (index === 0) return null;
          const previous = points[index - 1];
          if (previous === undefined) return null;
          return (
            <g key={point.ts}>
              <line
                x1={x(previous.ts)}
                y1={y(previous.ce)}
                x2={x(point.ts)}
                y2={y(point.ce)}
                stroke="var(--up)"
                strokeWidth="2"
              />
              <line
                x1={x(previous.ts)}
                y1={y(previous.pe)}
                x2={x(point.ts)}
                y2={y(point.pe)}
                stroke="var(--down)"
                strokeWidth="2"
              />
            </g>
          );
        })}
      </svg>
      <details>
        <summary>View intraday OI trend as table</summary>
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>CE OI</th>
              <th>PE OI</th>
              <th>PCR</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.ts}>
                <th>{asOfText(point.ts)}</th>
                <td>{point.ce.toLocaleString('en-IN')}</td>
                <td>{point.pe.toLocaleString('en-IN')}</td>
                <td>{point.pcr === null ? 'n/a' : point.pcr.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

export function AnalyticsPanel(props: AnalyticsPanelProps): React.JSX.Element {
  const snapshot = useMemo(
    () => buildChainSnapshot(props),
    [
      props.underlying,
      props.underlyingExchange,
      props.expiry,
      props.oiUnit,
      props.contracts,
      props.quotes,
      props.spot,
      props.asOf,
    ],
  );
  const summary = useMemo(() => createAnalyticsSummary(snapshot), [snapshot]);
  const aiContext = useMemo(
    () =>
      buildAIContext({
        snapshot,
        summary,
        analyticsConfig: ANALYTICS_CONFIG,
        exchange: props.underlyingExchange,
        freshness: props.freshness,
        excludeRawPrices: props.excludeRawPrices,
        marketStatus: props.marketStatus,
      }),
    [
      snapshot,
      summary,
      props.underlyingExchange,
      props.freshness.status,
      props.freshness.ageSeconds,
      props.excludeRawPrices,
      props.marketStatus,
    ],
  );
  const [snapshots, setSnapshots] = useState<OiSnapshotRecord[]>([]);

  useEffect(() => {
    props.onAiContext?.(aiContext);
  }, [aiContext, props.onAiContext]);

  useEffect(() => {
    let active = true;
    void openAppDb(logger).then(async (db) => {
      try {
        const all = await db.getAll('oi_snapshots');
        const filtered = all
          .filter(
            (item) => item.underlying === snapshot.underlying && item.expiry === snapshot.expiry,
          )
          .sort((left, right) => left.ts - right.ts);
        if (active) setSnapshots(filtered);
      } finally {
        db.close();
      }
    });
    return () => {
      active = false;
    };
  }, [snapshot.underlying, snapshot.expiry]);

  const asOf = props.asOf;
  const painDistance =
    summary.spot === null || summary.maxPain.value === null
      ? null
      : summary.spot - summary.maxPain.value;

  return (
    <section className="analytics-panel" aria-labelledby="analytics-title">
      <div className="analytics-panel-heading">
        <h2 id="analytics-title">Analytics</h2>
        {props.onExplain === undefined ? null : (
          <button
            type="button"
            className="button"
            onClick={() => props.onExplain?.({ template: 'explain-chain', context: aiContext })}
          >
            Explain chain
          </button>
        )}
      </div>
      <div className="analytics-cards">
        <MetricCard
          title="PCR"
          formula="sum(PE OI) / sum(CE OI)"
          formulaId="formula-pcr"
          asOf={asOf}
          onExplain={
            props.onExplain === undefined
              ? undefined
              : () => {
                  props.onExplain?.({
                    template: 'explain-metric',
                    context: aiContext,
                    metric: 'PCR_OI',
                  });
                }
          }
        >
          <strong>{summary.pcr.value === null ? 'n/a' : summary.pcr.value.toFixed(2)}</strong>
          {summary.pcr.partial ? (
            <p className="muted">Partial: {summary.pcr.excludedRows} row(s) excluded.</p>
          ) : null}
        </MetricCard>
        <MetricCard
          title="Max pain"
          formula="Choose the strike with the minimum sum of call and put writer payouts."
          formulaId="formula-max-pain"
          asOf={asOf}
          onExplain={
            props.onExplain === undefined
              ? undefined
              : () => {
                  props.onExplain?.({
                    template: 'explain-metric',
                    context: aiContext,
                    metric: 'MAX_PAIN',
                  });
                }
          }
        >
          <strong>
            {summary.maxPain.value === null ? 'n/a' : summary.maxPain.value.toLocaleString('en-IN')}
          </strong>
          {painDistance === null ? (
            <p className="muted">Distance unavailable</p>
          ) : (
            <p>
              {painDistance >= 0 ? '+' : '−'}
              {Math.abs(painDistance).toLocaleString('en-IN')} paise from spot
            </p>
          )}
        </MetricCard>
        <MetricCard
          title="Support / resistance"
          formula="Top 3 PE OI for support; top 3 CE OI for resistance."
          formulaId="formula-support-resistance"
          asOf={asOf}
          onExplain={
            props.onExplain === undefined
              ? undefined
              : () => {
                  props.onExplain?.({
                    template: 'explain-metric',
                    context: aiContext,
                    metric: 'SUPPORT_RESISTANCE',
                  });
                }
          }
        >
          <p>
            <strong>Support:</strong>{' '}
            {summary.supportResistance.support.map((level) => level.strike).join(', ') || 'n/a'}
          </p>
          <p>
            <strong>Resistance:</strong>{' '}
            {summary.supportResistance.resistance.map((level) => level.strike).join(', ') || 'n/a'}
          </p>
        </MetricCard>
        <MetricCard
          title="Build-up summary"
          formula="Classify price change and OI change with configured basis-point thresholds."
          formulaId="formula-build-up"
          asOf={asOf}
          onExplain={
            props.onExplain === undefined
              ? undefined
              : () => {
                  props.onExplain?.({
                    template: 'explain-metric',
                    context: aiContext,
                    metric: 'BUILD_UP',
                  });
                }
          }
        >
          <p>
            CE: LB {summary.buildUp.ce.longBuildUp} · SB {summary.buildUp.ce.shortBuildUp} · SC{' '}
            {summary.buildUp.ce.shortCovering} · LU {summary.buildUp.ce.longUnwinding} · N{' '}
            {summary.buildUp.ce.neutral}
          </p>
          <p>
            PE: LB {summary.buildUp.pe.longBuildUp} · SB {summary.buildUp.pe.shortBuildUp} · SC{' '}
            {summary.buildUp.pe.shortCovering} · LU {summary.buildUp.pe.longUnwinding} · N{' '}
            {summary.buildUp.pe.neutral}
          </p>
        </MetricCard>
        <MetricCard
          title="Stance"
          formula="Weighted PCR, spot vs max-pain, and build-up balance votes."
          formulaId="formula-stance"
          asOf={asOf}
          onExplain={
            props.onExplain === undefined
              ? undefined
              : () => {
                  props.onExplain?.({
                    template: 'explain-metric',
                    context: aiContext,
                    metric: 'STANCE',
                  });
                }
          }
        >
          <strong>{summary.stance.label}</strong>
          {summary.stance.scoreDisplay === null ? null : <p>Score {summary.stance.scoreDisplay}</p>}
          <details>
            <summary>Why</summary>
            <ul>
              {summary.stance.votes.map((vote) => (
                <li key={vote.metric}>
                  {vote.metric}:{' '}
                  {vote.vote === null
                    ? 'missing'
                    : vote.vote > 0
                      ? `+${String(vote.vote)}`
                      : vote.vote}{' '}
                  · weight {vote.weight}
                </li>
              ))}
            </ul>
          </details>
        </MetricCard>
      </div>
      <div className="analytics-charts">
        <OiStrikeChart snapshot={snapshot} asOf={asOf} />
        <OiChangeChart
          baseline={snapshots.length >= 2 ? (snapshots.at(-2) ?? null) : null}
          latest={snapshots.at(-1) ?? null}
        />
        <IntradayOiTrend snapshots={snapshots} />
      </div>
      <p className="chart-attribution">
        Charts use{' '}
        <a href="https://airbnb.io/visx" target="_blank" rel="noreferrer">
          visx
        </a>
        , MIT licensed.
      </p>
    </section>
  );
}
