import { isRunningInExpoGo } from 'expo';
import { Platform } from 'react-native';
import type { Permission } from 'react-native-health-connect';

export type ActivityResult =
  | { status: 'unavailable'; message: string }
  | { status: 'access-needed' }
  | { status: 'ready'; steps: number | null; activeKcal: number | null; readAt: Date };

export const activitySource = Platform.OS === 'ios' ? 'Salud' : 'Health Connect';

const stepCount = 'HKQuantityTypeIdentifierStepCount';
const activeEnergy = 'HKQuantityTypeIdentifierActiveEnergyBurned';
const stepPermission = { accessType: 'read', recordType: 'Steps' } satisfies Permission;
const caloriePermission = { accessType: 'read', recordType: 'ActiveCaloriesBurned' } satisfies Permission;

function todayRange() {
  const endDate = new Date();
  const startDate = new Date(endDate);
  startDate.setHours(0, 0, 0, 0);
  return { startDate, endDate };
}

function metricOrNull(value: number | undefined): number | null {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : null;
}

async function readAppleActivity(requestAccess: boolean): Promise<ActivityResult> {
  const healthKit = await import('@kingstinct/react-native-healthkit');
  if (!healthKit.isHealthDataAvailable()) {
    return { status: 'unavailable', message: 'Salud no está disponible en este dispositivo.' };
  }

  if (requestAccess && !await healthKit.requestAuthorization({ toRead: [stepCount, activeEnergy] })) {
    return { status: 'access-needed' };
  }

  const date = todayRange();
  const [stepBuckets, energyBuckets] = await Promise.all([
    healthKit.queryStatisticsCollectionForQuantity(stepCount, ['cumulativeSum'], date.startDate, { day: 1 }, {
      filter: { date }, unit: 'count',
    }),
    healthKit.queryStatisticsCollectionForQuantity(activeEnergy, ['cumulativeSum'], date.startDate, { day: 1 }, {
      filter: { date }, unit: 'kcal',
    }),
  ]);
  const isToday = (bucket: { startDate?: Date }) => bucket.startDate?.getTime() === date.startDate.getTime();

  return {
    status: 'ready',
    steps: metricOrNull(stepBuckets.find(isToday)?.sumQuantity?.quantity),
    activeKcal: metricOrNull(energyBuckets.find(isToday)?.sumQuantity?.quantity),
    readAt: date.endDate,
  };
}

async function readAndroidActivity(requestAccess: boolean): Promise<ActivityResult> {
  const healthConnect = await import('react-native-health-connect');
  const { SDK_AVAILABLE, SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED } = healthConnect.SdkAvailabilityStatus;
  const status = await healthConnect.getSdkStatus();
  if (status === SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) {
    return { status: 'unavailable', message: 'Instalá o actualizá Health Connect para leer la actividad.' };
  }
  if (status !== SDK_AVAILABLE || !await healthConnect.initialize()) {
    return { status: 'unavailable', message: 'Health Connect no está disponible en este dispositivo.' };
  }

  let granted = await healthConnect.getGrantedPermissions();
  const canRead = (permission: Permission) => granted.some(grant =>
    grant.accessType === permission.accessType && grant.recordType === permission.recordType,
  );
  const missing = [stepPermission, caloriePermission].filter(permission => !canRead(permission));
  if (requestAccess && missing.length > 0) {
    await healthConnect.requestPermission(missing);
    granted = await healthConnect.getGrantedPermissions();
  }

  const canReadSteps = canRead(stepPermission);
  const canReadCalories = canRead(caloriePermission);
  if (!canReadSteps && !canReadCalories) return { status: 'access-needed' };

  const { startDate, endDate } = todayRange();
  const timeRangeFilter = {
    operator: 'between' as const,
    startTime: startDate.toISOString(),
    endTime: endDate.toISOString(),
  };
  const [steps, energy] = await Promise.all([
    canReadSteps ? healthConnect.aggregateRecord({ recordType: 'Steps', timeRangeFilter }) : null,
    canReadCalories ? healthConnect.aggregateRecord({ recordType: 'ActiveCaloriesBurned', timeRangeFilter }) : null,
  ]);

  // The Android library returns zero for empty aggregates. Check the origin list to distinguish them.
  return {
    status: 'ready',
    steps: steps?.dataOrigins.length ? metricOrNull(steps.COUNT_TOTAL) : null,
    activeKcal: energy?.dataOrigins.length ? metricOrNull(energy.ACTIVE_CALORIES_TOTAL.inKilocalories) : null,
    readAt: endDate,
  };
}

export function readTodayActivity(requestAccess: boolean): Promise<ActivityResult> {
  if (isRunningInExpoGo()) {
    return Promise.resolve({ status: 'unavailable', message: 'Para conectar la actividad, abrí un build de desarrollo de Comida.' });
  }
  if (Platform.OS === 'ios') return readAppleActivity(requestAccess);
  if (Platform.OS === 'android') return readAndroidActivity(requestAccess);
  return Promise.resolve({ status: 'unavailable', message: 'La actividad está disponible en iOS y Android.' });
}
