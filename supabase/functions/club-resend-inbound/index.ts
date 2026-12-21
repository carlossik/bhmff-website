import { receiveClubEmail } from './handler.ts'

Deno.serve(request => receiveClubEmail(request))
