import schema from "./schema.json" with { type: "json" };
import { expandPlanDates } from "./plan-dates.mjs";
export const TODAY = "2026-09-28";
export const MAJORS = [
  "合同",
  "项目设计与方案",
  "研发",
  "物料生产",
  "运输",
  "现场检查",
  "现场安装与调试",
  "系统联调",
  "项目上线",
  "验收",
];
export const idKey = (key) =>
  schema.tables.find((t) => t.key === key)?.id_key ?? "id";
export const uid = (prefix) => prefix + "-" + crypto.randomUUID().slice(0, 8);
export const memberNames = ["张经理", "李工", "王工", "陈工"];
export const shortDate = (s) => (s ? s.slice(5).replace("-", "/") : "—");
const childNames = [
  "合同签订",
  "项目范围确认",
  "硬件方案确认",
  "API需求确认",
  "方案冻结与技术协议",
  "系统开发",
  "内部系统测试",
  "机器人与项目物料生产",
  "货架与围栏生产",
  "第一批运输与清关",
  "第二批运输与清关",
  "安全物料空运",
  "货架运输",
  "围栏运输",
  "地面勘查",
  "地面就绪报告",
  "地面整改",
  "网络建设",
  "电气施工",
  "地面码施工",
  "货架安装",
  "安全硬件安装",
  "STU导轨安装",
  "STU安装",
  "机器人部署",
  "软件部署",
  "地图与导航",
  "仿真测试",
  "UAT与API测试",
  "机械效率测试",
  "安全系统调试",
  "工作站PLC就绪",
  "全系统测试与爬坡",
  "入库上线",
  "出库上线",
  "产能爬坡",
  "初验",
  "客户培训",
  "生产终验",
];
export function makeDemo() {
  let childIndex = 0;
  const tasks = schema.seeds.map((t) => {
    const m = t.major_no;
    const end = ["10", "15", "18", "19", "20", "20", "02", "09", "15", "20"][
      m - 1
    ];
    return {
      ...t,
      name: t.node_type === "大节点" ? MAJORS[m - 1] : childNames[childIndex++],
      applicability: "适用",
      planned_start:
        m < 7
          ? "2026-09-01"
          : m === 7
            ? "2026-09-21"
            : m === 8
              ? "2026-09-28"
              : "2026-10-12",
      planned_finish: `2026-${m < 7 ? "09" : "10"}-${end}`,
      actual_start: m < 7 ? "2026-09-01" : null,
      actual_finish: m < 7 ? `2026-09-${end}` : null,
      status: m < 7 ? "已完成" : m < 9 ? "进行中" : "未开始",
      measure: "完成确认",
      owner_name: m === 7 ? "李工" : m === 8 ? "陈工" : "张经理",
      owner_id: m === 7 ? "U2" : m === 8 ? "U4" : "U1",
      detail: "按项目实施范围执行，保留计划与实际完成记录。",
    };
  });
  const find = (w) => tasks.find((t) => t.wbs === w);
  for (const w of ["7.1", "7.2", "7.3", "7.4", "7.5", "7.7"])
    Object.assign(find(w), {
      planned_finish: "2026-09-25",
      actual_start: "2026-09-21",
      actual_finish: "2026-09-24",
      status: "已完成",
    });
  const actions = [
    [
      "A1",
      "7.6",
      "开箱检查",
      "2026-09-22",
      "2026-09-23",
      "已完成",
      "2026-09-23",
    ],
    ["A2", "7.6", "入网与通信检查", "2026-09-24", "2026-09-25", "进行中", null],
    ["A3", "7.6", "参数调试", "2026-09-29", "2026-10-01", "未开始", null],
    ["A4", "7.8", "SLAM地图采集", "2026-09-25", "2026-09-30", "进行中", null],
    ["A5", "7.8", "定位与路线验证", "2026-10-01", "2026-10-02", "未开始", null],
    ["TAPI", "8.2", "入库接口测试", "2026-09-28", "2026-10-09", "进行中", null],
    [
      "TMAN",
      "8.6",
      "出入库业务场景联调",
      "2026-09-28",
      "2026-10-09",
      "进行中",
      null,
    ],
  ];
  actions.forEach(([task_id, parent, name, start, end, status, finish], i) =>
    tasks.push({
      task_id,
      parent_id: find(parent).task_id,
      wbs:
        parent +
        "." +
        (tasks.filter((t) => t.parent_id === find(parent).task_id).length + 1),
      major_no: Number(parent.split(".")[0]),
      node_type: "实施动作",
      name,
      applicability: "适用",
      planned_start: start,
      planned_finish: end,
      actual_start: status === "未开始" ? null : start,
      actual_finish: finish,
      status,
      measure: task_id.startsWith("T") ? "数量" : "完成确认",
      planned_quantity: task_id === "TAPI" ? 4 : task_id === "TMAN" ? 20 : null,
      quantity_source:
        task_id === "TAPI"
          ? "逐项用例"
          : task_id === "TMAN"
            ? "手工数量"
            : null,
      unit: task_id.startsWith("T") ? "项" : null,
      quantity_precision: 0,
      owner_name: i < 3 ? "李工" : i < 5 ? "王工" : "陈工",
      owner_id: i < 3 ? "U2" : i < 5 ? "U3" : "U4",
      detail:
        task_id === "A2"
          ? "按逐车网络配置表核对 IP、漫游与通信稳定性。"
          : "按项目实际范围拆解的执行动作。",
    }),
  );
  const members = memberNames.map((name, i) => ({
    member_id: "U" + (i + 1),
    name,
    role: i === 0 ? "项目经理" : "技术实施",
    organization: "项目实施团队",
    department: "项目交付",
    email: `demo${i + 1}@example.com`,
    phone: "",
    active: "是",
  }));
  const tests = [
    "入库任务下发",
    "状态回传与幂等",
    "任务取消与异常恢复",
    "断网重连",
  ].map((content, i) => ({
    record_id: "C" + (i + 1),
    task_id: "TAPI",
    content,
    category: "外部接口",
    planned_date: "2026-10-02",
    active: "是",
    sequence: i + 1,
  }));
  const quantities = [
    {
      record_id: "E1",
      record_kind: "实际执行",
      execution_kind: "用例执行",
      task_id: "TAPI",
      test_case_id: "C1",
      business_date: TODAY,
      test_result: "通过",
      attempt: 1,
      performed_by: "U4",
      performer_name: "陈工",
    },
    {
      record_id: "E2",
      record_kind: "实际执行",
      execution_kind: "完成确认",
      task_id: "TAPI",
      test_case_id: "C1",
      business_date: TODAY,
      performed_by: "U4",
      performer_name: "陈工",
    },
    {
      record_id: "E3",
      record_kind: "实际执行",
      execution_kind: "用例执行",
      task_id: "TAPI",
      test_case_id: "C2",
      business_date: TODAY,
      test_result: "失败",
      attempt: 1,
      performed_by: "U4",
      performer_name: "陈工",
    },
    {
      record_id: "E4",
      record_kind: "实际执行",
      execution_kind: "数量确认",
      task_id: "TMAN",
      business_date: TODAY,
      quantity: 5,
      unit: "项",
      performed_by: "U4",
      performer_name: "陈工",
    },
    {
      record_id: "DP1",
      record_kind: "日计划",
      task_id: "TMAN",
      business_date: TODAY,
      quantity: 8,
      unit: "项",
    },
  ];
  const issues = [
    [
      "I1",
      "AGV-007通信异常",
      "机器人",
      "P1",
      "李工",
      "2026-09-21",
      "AGV-007 在跨 AP 漫游时短暂掉线，入网检查无法完成。",
    ],
    [
      "I2",
      "第二批物料晚到",
      "物料",
      "P2",
      "陈工",
      "2026-09-21",
      "第二批充电站物流延期，影响安装计划。",
    ],
    [
      "I3",
      "接口回传重复",
      "系统接口",
      "P2",
      "陈工",
      "2026-09-22",
      "入库回传出现重复流水，需核对幂等策略。",
    ],
    [
      "I4",
      "货架标识待补充",
      "现场",
      "P3",
      "王工",
      "2026-09-18",
      "现场部分货架缺少标识。",
    ],
  ].map(
    (
      [
        issue_id,
        title,
        issue_type,
        severity,
        owner_name,
        occurred_at,
        description,
      ],
      i,
    ) => ({
      issue_id,
      sequence: i + 1,
      title,
      description,
      issue_type,
      severity,
      owner_name,
      owner_id: "U" + (memberNames.indexOf(owner_name) + 1),
      proposer_name: "王工",
      proposer_id: "U3",
      status: "处理中",
      occurred_at,
      registered_at: occurred_at,
      phase: "现场安装与调试",
      next_action:
        i === 0 ? "核对 AP 漫游参数并复测" : "协调责任方确认处理时间",
      expected_release: "2026-09-30",
    }),
  );
  const links = [
    {
      link_id: "L1",
      relation: "阻隔",
      source_type: "issues",
      source_id: "I1",
      target_type: "tasks",
      target_id: "A2",
      status: "有效",
      description: "通信检查无法完成",
    },
    {
      link_id: "L2",
      relation: "阻隔",
      source_type: "issues",
      source_id: "I1",
      target_type: "milestones",
      target_id: "MS1",
      status: "有效",
      description: "影响联调启动条件",
    },
    {
      link_id: "L3",
      relation: "关联",
      source_type: "devices",
      source_id: "D7",
      target_type: "issues",
      target_id: "I1",
      status: "有效",
    },
    {
      link_id: "L4",
      relation: "影响",
      source_type: "issues",
      source_id: "I1",
      target_type: "tasks",
      target_id: "TPL-9.1",
      status: "有效",
      description: "通信问题可能影响全部车辆入库上线",
    },
  ];
  const data = {
    project: {
      name: "示例仓储项目",
      number: "DEMO-WH-2026",
      customer: "示例客户",
      location: "欧洲 · 仓储园区",
      planned_start: "2026-09-01",
      planned_finish: "2026-10-20",
      timezone: "Europe/Amsterdam",
      p1_days: 5,
      p2_days: 5,
      p3_days: 5,
      current_plan_version: 1,
      calendar_version: 1,
      notes: "一期：机器人、系统与外部接口联调。",
    },
    members,
    scopes: [
      {
        scope_id: "SC1",
        name: "一期机器人",
        kind: "设备范围",
        device_kind: "AGV",
        device_model: "Q1P",
        planned_quantity: 12,
        unit: "台",
        navigation: "地面码",
        batch_name: "第一批",
      },
      {
        scope_id: "SC2",
        name: "入库业务",
        kind: "业务范围",
        notes: "入库调度与上游接口",
      },
    ],
    tasks,
    tests,
    quantities,
    issues,
    links,
    milestones: [
      {
        milestone_id: "MS1",
        name: "具备联调条件",
        planned_date: "2026-10-02",
        status: "未达成",
        owner_name: "张经理",
        conditions: "一期所需设备、软件与接口具备条件",
      },
      {
        milestone_id: "MS2",
        name: "入库业务上线",
        planned_date: "2026-10-12",
        status: "未达成",
        owner_name: "张经理",
      },
    ],
    devices: Array.from({ length: 12 }, (_, i) => ({
      device_id: "D" + (i + 1),
      kind: "AGV",
      nameplate: "Q1P",
      vehicle_no: "AGV-" + String(i + 1).padStart(3, "0"),
      sn: "DEMO-SN-" + String(i + 1).padStart(4, "0"),
      mobility: "移动设备",
      implementation_batch: "第一批",
      current_version: "示例版本 1.0",
      arrival_date: "2026-09-20",
    })),
    materials: [
      {
        record_id: "MAT1",
        record_kind: "合同物料",
        name: "Q1P机器人",
        material_code: "DEMO-Q1P",
        model: "Q1P",
        contract_quantity: 12,
        ordered_quantity: 12,
        unit: "台",
      },
      {
        record_id: "MAT2",
        record_kind: "合同物料",
        name: "充电站",
        material_code: "DEMO-CS",
        model: "标准型",
        contract_quantity: 4,
        ordered_quantity: 4,
        unit: "台",
      },
    ],
    deliveries: [
      {
        delivery_id: "DEL1",
        material_id: "MAT1",
        name: "Q1P机器人",
        batch: "第一批",
        planned_quantity: 12,
        received_quantity: 12,
        usable_quantity: 12,
        unit: "台",
        planned_date: "2026-09-20",
        actual_date: "2026-09-20",
        receiver_name: "李工",
      },
      {
        delivery_id: "DEL2",
        material_id: "MAT2",
        name: "充电站",
        batch: "第二批",
        planned_quantity: 4,
        received_quantity: 0,
        unit: "台",
        planned_date: "2026-09-26",
        shipment_no: "DEMO-LOG-02",
      },
    ],
    systems: [],
    site_records: [
      {
        record_id: "SITE1",
        record_kind: "现场配置",
        item: "工作站定位",
        station: "WS-01",
        position: "入库工位",
        notes: "固定设备安装位置",
      },
    ],
    upgrades: [],
    documents: [
      {
        record_id: "DOC1",
        record_kind: "项目信息资料",
        kind: "文件夹",
        name: "项目共享资料",
        link: "https://example.invalid/project-shared-resource",
        notes: "用户指定共享文件夹；原型不读取其内容",
      },
      {
        record_id: "DOC2",
        record_kind: "客户交付资料",
        kind: "文件",
        name: "网络配置交付清单",
        filename: "网络配置清单.xlsx",
        category: "As-built",
        status: "待提交",
        owner: "李工",
        version_date: "2026-09-28",
      },
    ],
    training: [],
    staffing: [
      {
        record_id: "ST1",
        person: "李工",
        position: "技术实施",
        work: "机器人部署",
        arrival: "2026-09-21",
        departure: "2026-10-09",
      },
    ],
    attendance: [],
    resource_week: [],
    risks: [
      {
        record_id: "R1",
        name: "上线前网络稳定性风险",
        level: "高",
        module: "现场网络",
        description: "跨AP通信尚未稳定",
        owner: "李工",
        response: "先完成一期漫游复测",
        status: "跟踪中",
      },
    ],
    requests: [],
    reports: [],
    daily_records: [],
    calendar: [],
    journal: [],
    baseline: tasks.map((t) => ({
      task_id: t.task_id,
      planned_start: t.planned_start,
      planned_finish: t.planned_finish,
    })),
    version: 1,
    workspace_kind: "demo",
  };
  fitSummaryDates(data.tasks);
  return data;
}
export { schema };

// Summary nodes span exactly their children (see plan-dates.mjs); a plan that does not pass the
// date checks is left as it is for the operator to correct.
export function fitSummaryDates(tasks) {
  let fitted;
  try { fitted = expandPlanDates(tasks).tasks; } catch { return 0; }
  let changed = 0;
  fitted.forEach((row, i) => {
    const task = tasks[i];
    if (task.planned_start === row.planned_start && task.planned_finish === row.planned_finish) return;
    task.planned_start = row.planned_start;
    task.planned_finish = row.planned_finish;
    changed++;
  });
  return changed;
}
