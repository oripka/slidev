import { templateConditionalStyles } from './conditional-styles'
import { templateConfigs } from './configs'
import { templateLegacyRoutes, templateLegacyTitles } from './deprecated'
import { templateGlobalLayers } from './global-layers'
import { templateGlobalHandoutBottom, templateGlobalHandoutCover, templateGlobalHandoutEnding } from './handout-components'
import { templateLayouts } from './layouts'
import { templateNavControls } from './nav-controls'
import { templateSetups } from './setups'
import { templateSlides } from './slides'
import { templateTitleRenderer, templateTitleRendererMd, templateTitles } from './titles'

export const templates = [
  templateConfigs,
  templateConditionalStyles,
  templateGlobalLayers,
  templateGlobalHandoutBottom,
  templateGlobalHandoutCover,
  templateGlobalHandoutEnding,
  templateNavControls,
  templateSlides,
  templateLayouts,
  templateTitleRenderer,
  templateTitleRendererMd,
  templateTitles,
  ...templateSetups,

  // Deprecated
  templateLegacyRoutes,
  templateLegacyTitles,
]
