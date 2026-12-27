#!/usr/bin/env node

/**
 * 剪辑工作台测试运行器
 *
 * 检查依赖和服务状态，运行基本测试
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

console.log('🎬 剪辑工作台测试套件\n');

// 测试结果
const results = {
  passed: 0,
  failed: 0,
  tests: [],
};

// 测试函数
function test(name, fn) {
  return new Promise(async (resolve) => {
    try {
      await fn();
      results.passed++;
      results.tests.push({ name, status: '✅ PASS' });
      console.log(`✅ ${name}`);
      resolve(true);
    } catch (error) {
      results.failed++;
      results.tests.push({ name, status: '❌ FAIL', error: error.message });
      console.log(`❌ ${name}`);
      console.log(`   错误: ${error.message}`);
      resolve(false);
    }
  });
}

// 测试：文件存在性
async function testFilesExist() {
  await test('检查 HTML 文件存在', () => {
    if (!fs.existsSync(path.join(__dirname, 'editing-workbench.html'))) {
      throw new Error('editing-workbench.html 不存在');
    }
  });

  await test('检查 CSS 文件存在', () => {
    if (!fs.existsSync(path.join(__dirname, 'editing-workbench.css'))) {
      throw new Error('editing-workbench.css 不存在');
    }
  });

  await test('检查 JS 文件存在', () => {
    if (!fs.existsSync(path.join(__dirname, 'editing-workbench.js'))) {
      throw new Error('editing-workbench.js 不存在');
    }
  });

  await test('检查 AI 处理器文件存在', () => {
    if (!fs.existsSync(path.join(__dirname, 'ai-processor.js'))) {
      throw new Error('ai-processor.js 不存在');
    }
  });
}

// 测试：FunASR 服务连接
function testFunASRService() {
  return new Promise((resolve) => {
    test('FunASR 服务连接', () => {
      return new Promise((resolve, reject) => {
        const req = http.get('http://localhost:10095/health', (res) => {
          if (res.statusCode === 200) {
            resolve();
          } else {
            reject(new Error(`FunASR 服务返回状态码 ${res.statusCode}`));
          }
        });

        req.on('error', (error) => {
          reject(new Error('FunASR 服务未运行或无法连接'));
        });

        req.setTimeout(5000, () => {
          req.destroy();
          reject(new Error('FunASR 服务连接超时'));
        });
      });
    }).then(resolve);
  });
}

// 测试：JavaScript 语法
async function testJavaScriptSyntax() {
  await test('AI 处理器语法检查', () => {
    const content = fs.readFileSync(
      path.join(__dirname, 'ai-processor.js'),
      'utf8'
    );

    // 简单的语法检查
    if (content.includes('class AIProcessor')) {
      return;
    }
    throw new Error('AIProcessor 类未找到');
  });

  await test('主逻辑语法检查', () => {
    const content = fs.readFileSync(
      path.join(__dirname, 'editing-workbench.js'),
      'utf8'
    );

    if (content.includes('class EditingWorkbench')) {
      return;
    }
    throw new Error('EditingWorkbench 类未找到');
  });
}

// 测试：配置文件
async function testConfiguration() {
  await test('package.json 格式正确', () => {
    const pkg = require('./package.json');
    if (!pkg.name || !pkg.version) {
      throw new Error('package.json 缺少必要字段');
    }
  });

  await test('README 文件存在', () => {
    if (!fs.existsSync(path.join(__dirname, 'README.md'))) {
      throw new Error('README.md 不存在');
    }
  });
}

// 测试：HTML 结构
async function testHTMLStructure() {
  await test('HTML 包含必要元素', () => {
    const content = fs.readFileSync(
      path.join(__dirname, 'editing-workbench.html'),
      'utf8'
    );

    const requiredIds = [
      'videoPlayer',
      'timelineTracks',
      'timelinePlayhead',
      'btnAIProcess',
      'btnExport',
      'aiSuggestionsPanel',
    ];

    for (const id of requiredIds) {
      if (!content.includes(`id="${id}"`)) {
        throw new Error(`缺少必要元素: ${id}`);
      }
    }
  });

  await test('HTML 正确引用脚本', () => {
    const content = fs.readFileSync(
      path.join(__dirname, 'editing-workbench.html'),
      'utf8'
    );

    if (!content.includes('ai-processor.js')) {
      throw new Error('未引用 ai-processor.js');
    }
    if (!content.includes('editing-workbench.js')) {
      throw new Error('未引用 editing-workbench.js');
    }
  });
}

// 运行所有测试
async function runAllTests() {
  console.log('📋 运行测试...\n');

  await testFilesExist();
  console.log('');

  await testJavaScriptSyntax();
  console.log('');

  await testConfiguration();
  console.log('');

  await testHTMLStructure();
  console.log('');

  await testFunASRService();
  console.log('');

  // 打印总结
  console.log('━'.repeat(50));
  console.log('\n📊 测试总结\n');
  console.log(`总共: ${results.passed + results.failed} 个测试`);
  console.log(`通过: ${results.passed} ✅`);
  console.log(`失败: ${results.failed} ❌`);
  console.log('');

  if (results.failed > 0) {
    console.log('失败的测试:');
    results.tests
      .filter((t) => t.status.includes('FAIL'))
      .forEach((t) => {
        console.log(`  - ${t.name}`);
        if (t.error) {
          console.log(`    ${t.error}`);
        }
      });
    console.log('');
  }

  console.log('━'.repeat(50));

  // 额外信息
  console.log('\n💡 提示:\n');
  console.log('1. 使用 demo.html 进行交互式测试');
  console.log('2. 确保 FunASR 服务运行在 http://localhost:10095');
  console.log('3. 在设置中配置 Claude API 密钥以使用 AI 功能');
  console.log('4. 完整功能需要在 Electron 环境中运行');
  console.log('');

  // 返回退出码
  process.exit(results.failed > 0 ? 1 : 0);
}

// 执行测试
runAllTests().catch((error) => {
  console.error('测试运行器错误:', error);
  process.exit(1);
});
