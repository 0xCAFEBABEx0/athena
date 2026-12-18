/**
 * One-off: create (or reset the API key of) the `web-frontend` service
 * account the Astro app uses for draft-content fetches. It has the `service`
 * role: its API key reads drafts but cannot log in to the admin or write.
 *
 *   bun run --filter @athena/cms payload run src/scripts/create-web-service-account.ts
 *
 * Prints the API key once — copy it into apps/web/.env as PAYLOAD_API_KEY
 * (and the web Vercel project's env).
 */
import { randomBytes, randomUUID } from 'crypto'

import config from '@/payload.config'
import { getPayload } from 'payload'

const EMAIL = 'web-frontend@service.local'

const run = async () => {
  const payload = await getPayload({ config })

  const apiKey = randomUUID()

  // The first user is always made an editor, so on an empty table this
  // account would get an editor key. Create a person's editor account first.
  const { totalDocs } = await payload.count({ collection: 'users' })
  if (totalDocs === 0) {
    console.error('No users yet: create an editor in the admin first, then run this again.')
    process.exit(1)
  }

  const existing = await payload.find({
    collection: 'users',
    where: { email: { equals: EMAIL } },
    limit: 1,
  })

  if (existing.docs[0]) {
    await payload.update({
      collection: 'users',
      id: existing.docs[0].id,
      data: { role: 'service', enableAPIKey: true, apiKey },
    })
    console.log(`Rotated API key for existing ${EMAIL}`)
  } else {
    await payload.create({
      collection: 'users',
      data: {
        name: 'web-frontend (service account)',
        email: EMAIL,
        role: 'service',
        password: randomBytes(32).toString('hex'),
        enableAPIKey: true,
        apiKey,
      },
    })
    console.log(`Created ${EMAIL}`)
  }

  console.log(`PAYLOAD_API_KEY=${apiKey}`)
  process.exit(0)
}

await run()
