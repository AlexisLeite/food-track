import { useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { activitySource, readTodayActivity } from './activity';
import type { ActivityResult } from './activity';

type PanelState = ActivityResult | { status: 'idle' | 'loading' | 'error' };

const numberFormat = new Intl.NumberFormat('es-UY', { maximumFractionDigits: 0 });
const readTimeFormat = new Intl.DateTimeFormat('es-UY', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
const readAction = {
  idle: 'Conectar actividad',
  loading: 'Leyendo actividad…',
  ready: 'Actualizar',
  'access-needed': 'Conectar actividad',
  unavailable: 'Reintentar',
  error: 'Reintentar',
} satisfies Record<PanelState['status'], string>;

function ActivityMetric({ label, value }: { label: string; value: number | null }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value === null ? 'Sin datos' : numberFormat.format(value)}</Text>
    </View>
  );
}

function ActivityDialog({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<PanelState>({ status: 'idle' });
  const inFlight = useRef(false);
  const loading = state.status === 'loading';
  const ready = state.status === 'ready';

  async function readActivity() {
    if (inFlight.current) return;
    inFlight.current = true;
    setState({ status: 'loading' });
    try {
      setState(await readTodayActivity(!ready));
    } catch {
      setState({ status: 'error' });
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <Modal animationType="fade" visible transparent onRequestClose={onClose}>
      <SafeAreaView style={styles.overlay}>
        <ScrollView contentContainerStyle={styles.overlayContent}>
          <View style={styles.panel} accessibilityViewIsModal>
            <View style={styles.panelHeader}>
              <Text accessibilityRole="header" style={styles.title}>Actividad de hoy</Text>
              <Pressable accessibilityRole="button" onPress={onClose} style={styles.textButton}>
                <Text style={styles.actionText}>Cerrar</Text>
              </Pressable>
            </View>
            <Text style={styles.label}>
              Comida lee tus pasos y calorías activas desde {activitySource} para mostrarlos en este teléfono.
            </Text>
            <View style={styles.results} accessibilityLiveRegion="polite">
              {ready && (
                <>
                  <ActivityMetric label="Pasos" value={state.steps} />
                  <ActivityMetric label="Calorías activas (kcal)" value={state.activeKcal} />
                  <Text style={styles.label}>Última lectura {readTimeFormat.format(state.readAt)}</Text>
                  {(state.steps === null || state.activeKcal === null) && (
                    <Text style={styles.label}>Si falta un dato, revisá los permisos y los registros en {activitySource}.</Text>
                  )}
                </>
              )}
              {state.status === 'access-needed' && (
                <Text style={styles.label}>Para ver la actividad, permití que Comida lea los datos en {activitySource}.</Text>
              )}
              {state.status === 'unavailable' && <Text style={styles.label}>{state.message}</Text>}
              {state.status === 'error' && (
                <Text style={styles.label}>No pudimos leer la actividad. Volvé a intentarlo.</Text>
              )}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ busy: loading, disabled: loading }}
              disabled={loading}
              onPress={readActivity}
              style={({ pressed }) => [styles.primaryButton, (pressed || loading) && styles.dimmed]}
            >
              <Text style={styles.primaryText}>{readAction[state.status]}</Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

export function ActivityPanel() {
  const [open, setOpen] = useState(false);

  return (
    <View style={styles.toolbar}>
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={styles.textButton}>
        <Text style={styles.actionText}>Actividad</Text>
      </Pressable>
      {open && <ActivityDialog onClose={() => setOpen(false)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  toolbar: { alignItems: 'flex-end', paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#424242' },
  textButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  actionText: { color: '#90cfaa', fontSize: 16, fontWeight: '600' },
  overlay: { flex: 1, backgroundColor: '#0009' },
  overlayContent: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  panel: { width: '100%', maxWidth: 440, backgroundColor: '#161616', borderColor: '#424242', borderWidth: 1, borderRadius: 12, padding: 20, gap: 12 },
  panelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, color: '#fff', fontSize: 22, fontWeight: '600' },
  label: { color: '#ccc', fontSize: 15, lineHeight: 22 },
  results: { gap: 10 },
  metric: { backgroundColor: '#232323', borderRadius: 8, padding: 12, gap: 3 },
  value: { color: '#fff', fontSize: 21, fontWeight: '600', fontVariant: ['tabular-nums'] },
  primaryButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, backgroundColor: '#90cfaa', borderRadius: 8 },
  primaryText: { color: '#161616', fontSize: 16, fontWeight: '600' },
  dimmed: { opacity: 0.65 },
});
