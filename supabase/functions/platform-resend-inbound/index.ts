import { receiveResendEmail } from './handler.ts'

Deno.serve(request => receiveResendEmail(request))
