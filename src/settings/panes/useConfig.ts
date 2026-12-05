import { settingsCall, type ConfigKey } from '../coreSettings';
import { useResource, useSettingAction } from './CoreControls';

const read = () => settingsCall(bridge => bridge.readConfig());
export function useConfig() {
  const resource = useResource(read);
  const action = useSettingAction();
  return {
    ...resource, busy: action.busy, writeError: action.error, run: action.run,
    change: (key: ConfigKey | 'defaultAccess', value: string | boolean) => {
      const version = resource.data?.version;
      if (!version) return;
      return action.run(async () => resource.setData(await settingsCall(bridge => bridge.writeConfig({ version, key, value }))));
    },
  };
}
