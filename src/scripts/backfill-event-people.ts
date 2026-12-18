// Links the owner and attendees of old calendar events to people of their organization.
// Dry run by default; it only writes with --apply. Add --verbose to print names (personal data).
//
// Run it only with the build already deployed: loading Strapi synchronizes the database schema,
// so an older build would drop the new event columns.
import { createStrapi } from '@strapi/strapi';
import { runEventPeopleBackfill } from '../utils/event-people-backfill';

async function main() {
  const args = new Set(process.argv.slice(2));
  const unknown = [...args].filter(arg => arg !== '--apply' && arg !== '--verbose');
  if (unknown.length > 0) {
    throw new Error(`Unknown option: ${unknown.join(', ')}. Use --apply and/or --verbose.`);
  }

  // Match `strapi start`: load the already-built application without binding an HTTP server.
  const strapi = await createStrapi({
    appDir: process.cwd(),
    distDir: 'dist',
  }).load();

  try {
    await runEventPeopleBackfill({
      strapi,
      apply: args.has('--apply'),
      verbose: args.has('--verbose'),
      print: line => console.log(line),
    });
  } finally {
    await strapi.destroy();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
