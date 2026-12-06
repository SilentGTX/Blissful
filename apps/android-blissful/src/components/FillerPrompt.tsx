import { useEffect } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import { colors, font } from '../theme/colors';
import { useMetrics } from '../theme/metrics';
import { Button } from './ui/Button';
import { FocusTrap } from './FocusTrap';
import { FillerBadge } from './FillerBadge';
import { describeFillerRun, type FillerKind, type FillerRun } from '../lib/animeFiller';

// "The next N episodes are filler. Are you sure you want to watch?" — the TV
// port of the web's FillerEpisodeModal. Raised when an Anime Kitsu filler run is
// about to start (Detail episode pick, the player's next button / Episodes
// drawer / binge auto-advance). Skip (default focus, when there is a canon
// episode to go to) jumps past the run; Watch anyway acknowledges the whole run
// so the rest of it plays without asking. Back = `onBack`.
export function FillerPrompt({
  run,
  kind,
  onSkip,
  onWatch,
  onBack,
}: {
  run: FillerRun;
  kind: FillerKind;
  /** null when the run reaches the end of what MAL lists (nothing to skip to). */
  onSkip: (() => void) | null;
  onWatch: () => void;
  /** Hardware Back while the prompt is up (registered last, so it wins). */
  onBack?: () => void;
}) {
  const m = useMetrics();
  useEffect(() => {
    if (!onBack) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onBack(); return true; });
    return () => sub.remove();
  }, [onBack]);
  return (
    <View style={styles.overlay}>
      <FocusTrap
        style={{
          width: m.s(660),
          borderRadius: m.s(20),
          backgroundColor: '#101116',
          borderWidth: 1,
          borderColor: colors.hairline,
          padding: m.s(28),
        }}
      >
        <View style={{ flexDirection: 'row' }}>
          <FillerBadge kind={kind} size={12} />
        </View>
        <Text style={{ fontFamily: font.bodySemi, fontSize: m.s(34), color: '#fff', marginTop: m.s(12) }}>
          {describeFillerRun(run, kind, 'next')}
        </Text>
        <Text style={{ fontFamily: font.body, fontSize: m.s(22), color: 'rgba(255,255,255,0.7)', marginTop: m.s(10) }}>
          {run.nextCanon != null
            ? `The story picks up again at episode ${run.nextCanon}. Are you sure you want to watch?`
            : 'Are you sure you want to watch?'}
        </Text>
        <View style={{ gap: m.s(12), marginTop: m.s(24) }}>
          {onSkip && run.nextCanon != null ? (
            <Button label={`Skip to episode ${run.nextCanon}`} variant="accent" fullWidth autoFocus onPress={onSkip} />
          ) : null}
          <Button label="Watch anyway" fullWidth autoFocus={!onSkip || run.nextCanon == null} onPress={onWatch} />
        </View>
      </FocusTrap>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 200,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.7)',
  },
});
