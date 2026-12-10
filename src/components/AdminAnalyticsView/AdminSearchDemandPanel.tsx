import AdminAnalyticsMetricCard from './AdminAnalyticsMetricCard'
import AdminSearchDemandRangeLinks from './AdminSearchDemandRangeLinks'
import AdminSearchDemandTable from './AdminSearchDemandTable'
import {
  SEARCH_DEMAND_DESCRIPTION,
  SEARCH_DEMAND_EMPTY_STATE,
  SEARCH_DEMAND_METRICS,
  SEARCH_DEMAND_SOURCES_PREFIX,
  SEARCH_DEMAND_TITLE,
  SEARCH_DEMAND_TOP_TITLE,
  SEARCH_DEMAND_UNMET_DESCRIPTION,
  SEARCH_DEMAND_UNMET_EMPTY_STATE,
  SEARCH_DEMAND_UNMET_TITLE,
} from './constants'
import styles from './index.module.scss'
import type { AdminSearchDemandPanelProps } from './types'
import { formatSearchSourceCounts } from './utils'

const AdminSearchDemandPanel = (props: AdminSearchDemandPanelProps) => {
  return (
    <section className={styles.panel} id="search-demand">
      <div className={styles.panelHeader}>
        <div>
          <h2>{SEARCH_DEMAND_TITLE}</h2>
          <p>{SEARCH_DEMAND_DESCRIPTION}</p>
        </div>
        <AdminSearchDemandRangeLinks days={props.searchDemand.days} />
      </div>

      <div className={styles.metrics}>
        {SEARCH_DEMAND_METRICS.map((metric) => (
          <AdminAnalyticsMetricCard
            key={metric.key}
            label={metric.label}
            value={props.searchDemand.overview[metric.key]}
          />
        ))}
      </div>

      {props.searchDemand.sources.length > 0 ? (
        <p className={styles.searchSources}>
          {SEARCH_DEMAND_SOURCES_PREFIX} {formatSearchSourceCounts(props.searchDemand.sources)}
        </p>
      ) : null}

      <h3 className={styles.searchSubheading}>{SEARCH_DEMAND_TOP_TITLE}</h3>
      {props.searchDemand.topSearches.length === 0 ? (
        <p className={styles.emptyState}>{SEARCH_DEMAND_EMPTY_STATE}</p>
      ) : (
        <AdminSearchDemandTable terms={props.searchDemand.topSearches} />
      )}

      <h3 className={styles.searchSubheading}>{SEARCH_DEMAND_UNMET_TITLE}</h3>
      <p className={styles.searchSubheadingNote}>{SEARCH_DEMAND_UNMET_DESCRIPTION}</p>
      {props.searchDemand.unmetSearches.length === 0 ? (
        <p className={styles.emptyState}>{SEARCH_DEMAND_UNMET_EMPTY_STATE}</p>
      ) : (
        <AdminSearchDemandTable terms={props.searchDemand.unmetSearches} />
      )}
    </section>
  )
}

export default AdminSearchDemandPanel
