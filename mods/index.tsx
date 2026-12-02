// The plugin's one hooks module (hooks/hooks.json names it under "modules"). Each mod exports
// its own register; this file only calls them in turn.
import type { Register } from 'claude-code'

import { register as band } from './band'
import { register as compactTools } from './compact-tools'
import { register as masterPane } from './master-pane'
import { register as safetyGuard } from './safety-guard'

export const register: Register = (on, options) => {
  band(on, options)
  compactTools(on, options)
  masterPane(on, options)
  safetyGuard(on, options)
}
