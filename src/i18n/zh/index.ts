import { s0402core } from './s0402core';
import { common } from './common';
import { settingsA } from './settingsA';
import { settingsB } from './settingsB';
import { organicA } from './organicA';
import { organicB } from './organicB';
import { transcript } from './transcript';
import { surfaces } from './surfaces';
import { app } from './app';
import { s0401 } from './s0401';
import { s0402 } from './s0402';
import { s0402welcome } from './s0402welcome';

export const ZH = {
  ...s0402core,
  ...common, ...settingsA, ...settingsB, ...organicA, ...organicB, ...transcript, ...surfaces, ...app, ...s0401,
  ...s0402,
  ...s0402welcome,
};
