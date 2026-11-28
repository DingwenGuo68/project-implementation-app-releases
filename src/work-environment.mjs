export const WORK_ENVIRONMENTS = ["测试环境", "生产环境"];

export const workEnvironment = value => WORK_ENVIRONMENTS.includes(value) ? value : "";

export function suggestedTestEnvironment(testCase, task) {
  const text = [testCase?.category, testCase?.content, task?.name].filter(Boolean).join(" ");
  return /接口|\bAPI\b/i.test(text) ? "测试环境" : "";
}
