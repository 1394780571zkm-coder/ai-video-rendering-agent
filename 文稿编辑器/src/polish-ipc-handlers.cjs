/**
 * 文稿润色功能的IPC处理器
 * 在main.cjs中注册,为渲染进程提供润色相关功能
 */

const { ipcMain } = require('electron');
const { referenceArticleStore } = require('./reference-article-store.cjs');
const { writingPolishEngine } = require('./writing-polish-engine.cjs');

/**
 * 注册所有润色相关的IPC处理器
 */
function registerPolishIPCHandlers() {
  // ========== 参考文稿管理 ==========

  /**
   * 添加参考文稿
   */
  ipcMain.handle('polish:add-reference', async (event, { title, content, meta }) => {
    try {
      const article = await referenceArticleStore.addArticle({ title, content, meta });
      return { success: true, article };
    } catch (error) {
      console.error('添加参考文稿失败:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * 获取参考文稿列表
   */
  ipcMain.handle('polish:list-references', async () => {
    try {
      const articles = await referenceArticleStore.listArticles();
      return { success: true, articles };
    } catch (error) {
      console.error('获取参考文稿列表失败:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * 获取单个参考文稿详情
   */
  ipcMain.handle('polish:get-reference', async (event, { id }) => {
    try {
      const article = await referenceArticleStore.getArticle(id);
      return { success: true, article };
    } catch (error) {
      console.error('获取参考文稿详情失败:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * 删除参考文稿
   */
  ipcMain.handle('polish:delete-reference', async (event, { id }) => {
    try {
      const result = await referenceArticleStore.deleteArticle(id);
      return { success: result };
    } catch (error) {
      console.error('删除参考文稿失败:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * 更新参考文稿元信息
   */
  ipcMain.handle('polish:update-reference-meta', async (event, { id, meta }) => {
    try {
      const article = await referenceArticleStore.updateArticleMeta(id, meta);
      return { success: true, article };
    } catch (error) {
      console.error('更新参考文稿元信息失败:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * 搜索参考文稿
   */
  ipcMain.handle('polish:search-references', async (event, { query }) => {
    try {
      const articles = await referenceArticleStore.searchArticles(query);
      return { success: true, articles };
    } catch (error) {
      console.error('搜索参考文稿失败:', error);
      return { success: false, error: error.message };
    }
  });

  // ========== 润色引擎 ==========

  /**
   * 设置活跃的参考文稿
   */
  ipcMain.handle('polish:set-active-references', async (event, { referenceIds }) => {
    try {
      const count = await writingPolishEngine.setActiveReferences(referenceIds);
      return { success: true, count };
    } catch (error) {
      console.error('设置活跃参考文稿失败:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * 更新当前草稿
   */
  ipcMain.handle('polish:update-draft', async (event, { content }) => {
    try {
      writingPolishEngine.updateDraft(content);
      return { success: true };
    } catch (error) {
      console.error('更新当前草稿失败:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * 生成润色建议
   */
  ipcMain.handle('polish:generate-suggestions', async (event, options = {}) => {
    try {
      const result = await writingPolishEngine.generatePolishSuggestions(options);
      return result;
    } catch (error) {
      console.error('生成润色建议失败:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * 从文件导入参考文稿
   */
  ipcMain.handle('polish:import-from-file', async (event, { filePath }) => {
    try {
      const fs = require('fs').promises;
      const path = require('path');

      const content = await fs.readFile(filePath, 'utf-8');
      const fileName = path.basename(filePath, path.extname(filePath));

      const article = await referenceArticleStore.addArticle({
        title: fileName,
        content,
        meta: {
          importedFrom: filePath,
          importedAt: new Date().toISOString()
        }
      });

      return { success: true, article };
    } catch (error) {
      console.error('从文件导入参考文稿失败:', error);
      return { success: false, error: error.message };
    }
  });

  /**
   * 批量导入参考文稿
   */
  ipcMain.handle('polish:batch-import', async (event, { articles }) => {
    try {
      const results = [];

      for (const item of articles) {
        try {
          const article = await referenceArticleStore.addArticle(item);
          results.push({ success: true, article });
        } catch (error) {
          results.push({
            success: false,
            title: item.title,
            error: error.message
          });
        }
      }

      return { success: true, results };
    } catch (error) {
      console.error('批量导入参考文稿失败:', error);
      return { success: false, error: error.message };
    }
  });

  console.log('文稿润色IPC处理器已注册');
}

module.exports = { registerPolishIPCHandlers };
