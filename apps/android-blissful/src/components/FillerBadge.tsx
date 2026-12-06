import { Text, View } from 'react-native';
import { font } from '../theme/colors';
import { useMetrics } from '../theme/metrics';
import type { FillerKind } from '../lib/animeFiller';

// "Filler" / "Recap" chip on episode cards (Detail list, player Episodes drawer,
// pause overlay). Same colours as the web's FillerBadge (Tailwind orange-400 /
// violet-300 on black text) so it reads the same on every platform.
export const FILLER_COLORS: Record<FillerKind, string> = {
  filler: '#fb923c',
  recap: '#c4b5fd',
};

export function FillerBadge({ kind, size = 10 }: { kind: FillerKind; size?: number }) {
  const m = useMetrics();
  return (
    <View style={{ borderRadius: m.s(5), backgroundColor: FILLER_COLORS[kind], paddingHorizontal: m.s(7), paddingVertical: m.s(2) }}>
      <Text style={{ fontFamily: font.bodySemi, fontSize: m.s(size), letterSpacing: m.s(1), color: '#000' }}>
        {kind === 'filler' ? 'FILLER' : 'RECAP'}
      </Text>
    </View>
  );
}
