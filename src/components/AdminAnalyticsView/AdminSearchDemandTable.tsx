import { SEARCH_DEMAND_TABLE_HEADERS } from './constants'
import styles from './index.module.scss'
import type { AdminSearchDemandTableProps } from './types'
import { formatSearchSources, formatTimestamp } from './utils'

const AdminSearchDemandTable = (props: AdminSearchDemandTableProps) => {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            {SEARCH_DEMAND_TABLE_HEADERS.map((header) => (
              <th key={header}>{header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.terms.map((term) => (
            <tr key={term.term}>
              <td className={styles.searchTerm}>{term.term}</td>
              <td>{term.searchers.toLocaleString()}</td>
              <td>{term.searches.toLocaleString()}</td>
              <td>{term.noResultSearches.toLocaleString()}</td>
              <td>{formatSearchSources(term.sources)}</td>
              <td>{formatTimestamp(term.lastSearchedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default AdminSearchDemandTable
