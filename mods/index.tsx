// The plugin's one hooks module (hooks/hooks.json names it under "modules"). Each mod exports
// its own register; this file only calls them in turn.
import type { Register } from 'claude-code'

import { register as band } from './band'

export const register: Register = (on, options) => {
  band(on, options)
}
