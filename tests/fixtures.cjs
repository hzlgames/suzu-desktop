'use strict'
// These templates exist only in the authoring workspace. The application
// itself loads data from the active local profile.
const {registerPreset}=require('../electron/personas.cjs')
for(const preset of Object.values(require('../scripts/persona-source.cjs')))registerPreset(preset)
