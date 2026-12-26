import { handleVerification } from './handler.ts'

Deno.serve(request => handleVerification(request))
