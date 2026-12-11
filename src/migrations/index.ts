import * as migration_20260309_235650_backfill_product_prices_usd from './20260309_235650_backfill_product_prices_usd';
import * as migration_20260426_130000_migrate_media_from_vercel_blob from './20260426_130000_migrate_media_from_vercel_blob';
import * as migration_20260627_103000_create_default_bot_user from './20260627_103000_create_default_bot_user';
import * as migration_20261204_120000_backfill_post_hot_score from './20261204_120000_backfill_post_hot_score';
import * as migration_20261204_150000_migrate_legacy_tribe_ids from './20261204_150000_migrate_legacy_tribe_ids';
import * as migration_20261208_120000_recount_content_counters from './20261208_120000_recount_content_counters';
import * as migration_20261208_130000_backfill_company_is_private from './20261208_130000_backfill_company_is_private';
import * as migration_20261205_120000_backfill_tribe_slugs from './20261205_120000_backfill_tribe_slugs';
import * as migration_20261211_180000_backfill_listing_type from './20261211_180000_backfill_listing_type';

export const migrations = [
  {
    up: migration_20260309_235650_backfill_product_prices_usd.up,
    down: migration_20260309_235650_backfill_product_prices_usd.down,
    name: '20260309_235650_backfill_product_prices_usd'
  },
  {
    up: migration_20260426_130000_migrate_media_from_vercel_blob.up,
    down: migration_20260426_130000_migrate_media_from_vercel_blob.down,
    name: '20260426_130000_migrate_media_from_vercel_blob'
  },
  {
    up: migration_20260627_103000_create_default_bot_user.up,
    down: migration_20260627_103000_create_default_bot_user.down,
    name: '20260627_103000_create_default_bot_user'
  },
  {
    up: migration_20261204_120000_backfill_post_hot_score.up,
    down: migration_20261204_120000_backfill_post_hot_score.down,
    name: '20261204_120000_backfill_post_hot_score'
  },
  {
    up: migration_20261204_150000_migrate_legacy_tribe_ids.up,
    down: migration_20261204_150000_migrate_legacy_tribe_ids.down,
    name: '20261204_150000_migrate_legacy_tribe_ids'
  },
  {
    up: migration_20261208_120000_recount_content_counters.up,
    down: migration_20261208_120000_recount_content_counters.down,
    name: '20261208_120000_recount_content_counters'
  },
  {
    up: migration_20261208_130000_backfill_company_is_private.up,
    down: migration_20261208_130000_backfill_company_is_private.down,
    name: '20261208_130000_backfill_company_is_private'
  },
  {
    up: migration_20261205_120000_backfill_tribe_slugs.up,
    down: migration_20261205_120000_backfill_tribe_slugs.down,
    name: '20261205_120000_backfill_tribe_slugs'
  },
  {
    up: migration_20261211_180000_backfill_listing_type.up,
    down: migration_20261211_180000_backfill_listing_type.down,
    name: '20261211_180000_backfill_listing_type'
  },
];
