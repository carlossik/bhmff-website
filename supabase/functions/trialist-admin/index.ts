import { handleTrial } from './handler.ts'

Deno.serve(request => handleTrial(request))
