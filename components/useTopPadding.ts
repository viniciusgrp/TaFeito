import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function useTopPadding(extra = 16) {
  const { top } = useSafeAreaInsets();
  return top + extra;
}
