import test from "node:test";
import assert from "node:assert/strict";
import { categoryFromIssueTitle, issueCategoryOptions } from "../src/issue-categories.mjs";

const categories = issueCategoryOptions([{ issue_type: "库位策略" }, { issue_type: "rcs" }]);

test("new issue titles recognise existing category headings and normalise system names", () => {
  assert.equal(categoryFromIssueTitle("[rcs] 通讯异常", categories), "RCS");
  assert.equal(categoryFromIssueTitle("WMS库存回传失败", categories), "WMS");
  assert.equal(categoryFromIssueTitle("【库位策略】入库未匹配", categories), "库位策略");
  assert.equal(categoryFromIssueTitle("算法：避让路径异常", categories), "算法");
  assert.equal(categories.filter(category => category === "RCS").length, 1);
});

test("title classification ignores embedded mentions and longer unknown system names", () => {
  assert.equal(categoryFromIssueTitle("现场查到 RCU 通讯失败", categories), "");
  assert.equal(categoryFromIssueTitle("回传 RCS 失败", categories), "");
  assert.equal(categoryFromIssueTitle("RCS2 连接异常", categories), "");
  assert.equal(categoryFromIssueTitle("[紧急] RCS 连接异常", categories), "");
});
