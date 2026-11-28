import React from 'react'
import { Composition } from 'remotion'
import { Demo } from './Demo'
import { DUR, FPS } from './timeline.mjs'

export const Root = () => <Composition id="Demo" component={Demo} durationInFrames={DUR * FPS} fps={FPS} width={1920} height={1080} />
