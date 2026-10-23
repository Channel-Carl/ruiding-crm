import { reactive, ref } from 'vue';
import { businessParameterDefaults, type BusinessParameterValue } from '@ruiding/shared';
import { getEffectiveBusinessParameters } from '../api/business-parameters';
export const effectiveParameters = reactive<Record<string, BusinessParameterValue>>({
  ...businessParameterDefaults,
});
export function setEffectiveParameters(values: Record<string, BusinessParameterValue>) {
  Object.assign(effectiveParameters, values);
}
export function resetEffectiveParameters() {
  Object.assign(effectiveParameters, businessParameterDefaults);
}
export const parameterLoadError = ref('');
export async function loadEffectiveParameters() {
  try {
    const snapshot = await getEffectiveBusinessParameters();
    setEffectiveParameters(snapshot.values);
    parameterLoadError.value = '';
  } catch (error) {
    parameterLoadError.value = error instanceof Error ? error.message : '业务参数加载失败，请重试';
  }
}
