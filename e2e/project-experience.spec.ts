import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test.use({ baseURL: "http://localhost:3000", locale: "zh-CN" });
test.skip(process.env.SHAREBRAIN_E2E !== "local", "Run against an isolated local development stack");
test("project, modules, nested documents, links and recovery", async ({ page, request }) => {
  test.setTimeout(100000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  const name = "验收" + randomUUID().slice(0, 8);
  const create = await request.post("/api/projects", { data: { name } });
  expect(create.ok()).toBeTruthy();
  const { id } = await create.json();
  const base = "/api/projects/" + id;
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const menu = async (item: string, label: string) => {
    await button("更多操作 · " + item)
      .last()
      .click();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
  };
  const save = async (value: string) => {
    await dialog.getByRole("textbox").first().fill(value);
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  try {
    await page.goto("/projects/" + id + "/settings");
    const mod = "需求分析";
    await page.getByLabel("自定义模块名称").fill(mod);
    await button("添加模块").click();
    await expect(page.getByText(mod, { exact: true })).toBeVisible();
    const modules = (await (await request.get(base + "/modules")).json()).items;
    const moduleId = modules.find((m: { name: string }) => m.name === mod).id;
    const path = "/projects/" + id + "/modules/" + moduleId;
    const ref = "关联目标" + name;
    await request.post(base + "/documents", { data: { moduleId, title: ref } });
    await page.goto(path);
    await button("新建目录").click();
    await save("备用目录");
    await button("全部文档").last().click();
    await expect(page).toHaveURL(new RegExp(moduleId + "$"));
    await button("新建目录").click();
    await save("甲目录");
    await expect(page).toHaveURL(/folderId=/);
    const folderUrl = page.url();
    await menu("甲目录", "上移");
    await expect
      .poll(async () => (await (await request.get(base + "/folders?moduleId=" + moduleId)).json()).items[0].name)
      .toBe("甲目录");
    await button("新建目录").click();
    await save("乙目录");
    await expect.poll(() => page.url()).not.toBe(folderUrl);
    await button("新建页面").click();
    await save("子文档");
    await expect(page).toHaveURL(/documents\//);
    await page.getByText(/^文档关系/).click();
    await button("添加文档链接").click();
    await dialog.getByRole("textbox").fill(ref);
    await dialog.getByRole("button", { name: new RegExp(ref) }).click();
    await expect(page.locator("details").getByText(ref, { exact: true })).toBeVisible();
    await page.getByLabel("文档标题", { exact: true }).fill("快速改名");
    await button("返回项目").click();
    await expect(button("快速改名").last()).toBeVisible();
    await menu("快速改名", "重命名");
    const rename = page.getByRole("textbox", { name: "重命名" });
    await rename.fill("已修改");
    await rename.press("Enter");
    await expect(button("已修改").last()).toBeVisible();
    await menu("已修改", "移动到目录");
    await dialog.getByPlaceholder("搜索名称或路径").fill("甲");
    await dialog.getByRole("button", { name: "甲目录", exact: true }).click();
    await expect(button("已修改")).toHaveCount(1);
    await page.goto(folderUrl);
    await expect(button("已修改")).toHaveCount(2);
    await button("展开或折叠 · 甲目录").click();
    await expect(button("已修改")).toHaveCount(1);
    await button("展开或折叠 · 甲目录").click();
    await expect(button("已修改")).toHaveCount(2);
    await button("已修改").last().dragTo(button("乙目录").last());
    await expect(button("已修改")).toHaveCount(1);
    await button("乙目录").last().click();
    await expect(button("已修改")).toHaveCount(2);
    await page.goto(folderUrl);
    await menu("乙目录", "删除");
    await dialog.getByRole("button", { name: "删除", exact: true }).click();
    await expect(button("乙目录")).toHaveCount(0);
    await expect(button("已修改")).toHaveCount(2);
    await page.setViewportSize({ width: 320, height: 700 });
    await button("文档目录").click();
    await expect(dialog.getByText("甲目录", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await menu(name, "归档项目");
    await page.getByRole("tab", { name: "已归档" }).click();
    await expect(button("更多操作 · " + name)).toBeVisible();
    await page.goto(folderUrl);
    await expect(button("已修改")).toHaveCount(2);
    await expect(button("新建页面")).toHaveCount(0);
    await page.goto("/");
    await page.getByRole("tab", { name: "已归档" }).click();
    await menu(name, "移入回收站");
    await dialog.getByRole("button", { name: "移入回收站" }).click();
    await page.getByRole("tab", { name: "回收站" }).click();
    await menu(name, "恢复项目");
    await page.getByRole("tab", { name: "已归档" }).click();
    await menu(name, "恢复项目");
    await page.getByRole("tab", { name: "进行中" }).click();
    await expect(button("更多操作 · " + name)).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await request.delete(base);
    await request.delete(base + "/permanent", { data: { confirmName: name } });
  }
});
