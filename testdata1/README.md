# Test Data Backup

This directory contains a direct Mongo export of the live test data from the remote server.
It is intended for the `devserver1` deployment, which uses the `liberland_devserver1` database by default.

Included collections:
- `companies`
- `users`
- `accounts`
- `media`
- `identities`
- `startups`
- `jobs`
- `products`
- `comments`
- `addresses`
- `carts`
- `orders`
- `transactions`
- `pages`
- `forms`
- `form-submissions`
- `redirects`
- `subscribers`
- `notification-subscriptions`
- `reports`
- `information-requests`
- `searches`
- `posts`
- `company-likes`
- `identity-likes`
- `venture-likes`
- `job-likes`
- `product-likes`
- `post-likes`
- `comment-likes`
- `syndications`

Omitted on purpose:
- `_versions` collections
- auth/system collections like `sessions`, `verifications`, `oauth*`, and Payload internal collections
- empty collections were exported once and then pruned because they contained only `[]`

These files are raw `mongoexport` output. They keep Mongo fields like `_id`, dates, and `__v` intact so the backup stays faithful to the source data.

Test login:
- Email: `dorian.sternvukotic+testdata1@gmail.com`
- Password: none in this directory. `deploy-space.sh --test-data` sets the value of `TEST_ADMIN_PASSWORD` (16 to 128 letters, digits, `-` or `_`), or generates one and shows it once at the end of the deploy.
