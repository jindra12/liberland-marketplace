import { SEARCH_DEMAND_DAY_OPTIONS } from '@/utilities/analytics/searchDemand'
import { SEARCH_DEMAND_RANGE_LABEL } from './constants'
import styles from './index.module.scss'
import type { AdminSearchDemandRangeLinksProps } from './types'
import { getSearchDaysHref } from './utils'

const AdminSearchDemandRangeLinks = (props: AdminSearchDemandRangeLinksProps) => {
  return (
    <nav aria-label="Search demand period" className={styles.rangeLinks}>
      <span className={styles.generatedAt}>{SEARCH_DEMAND_RANGE_LABEL}</span>
      {SEARCH_DEMAND_DAY_OPTIONS.map((option) =>
        option === props.days ? (
          <span aria-current="true" className={styles.paginationLinkDisabled} key={option}>
            {option} days
          </span>
        ) : (
          <a className={styles.paginationLink} href={getSearchDaysHref(option)} key={option}>
            {option} days
          </a>
        ),
      )}
    </nav>
  )
}

export default AdminSearchDemandRangeLinks
