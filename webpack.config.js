// Build setup adapted from RemNote's plugin template (MIT, see LICENSE).
// The CSS pipeline is left out on purpose: the widgets carry their own
// <style> block, so nothing depends on how RemNote loads stylesheets.
const fs = require('fs');
const path = require('path');

const HtmlWebpackPlugin = require('html-webpack-plugin');
const { ESBuildMinifyPlugin } = require('esbuild-loader');
const { ProvidePlugin, BannerPlugin } = require('webpack');
const ReactRefreshWebpackPlugin = require('@pmmmwh/react-refresh-webpack-plugin');
const CopyPlugin = require('copy-webpack-plugin');

const isProd = process.env.NODE_ENV === 'production';
const isDevelopment = !isProd;

const SANDBOX_SUFFIX = '-sandbox';
const WIDGET_DIR = path.resolve(__dirname, 'src/widgets');

// Every file in src/widgets is a widget. RemNote loads `<name>.js` when the
// plugin runs natively and `<name>-sandbox.js` inside the sandbox iframe.
const entry = {};
for (const file of fs.readdirSync(WIDGET_DIR)) {
  if (!/\.tsx?$/.test(file)) continue;
  const name = file.replace(/\.tsx?$/, '');
  const source = path.join(WIDGET_DIR, file);
  entry[name] = source;
  entry[`${name}${SANDBOX_SUFFIX}`] = source;
}

const config = {
  mode: isProd ? 'production' : 'development',
  entry,
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
    publicPath: '',
  },
  resolve: {
    extensions: ['.js', '.jsx', '.ts', '.tsx'],
  },
  module: {
    rules: [
      {
        test: /\.(ts|tsx|jsx|js)?$/,
        loader: 'esbuild-loader',
        options: {
          loader: 'tsx',
          target: 'es2020',
          minify: false,
        },
      },
    ],
  },
  plugins: [
    new HtmlWebpackPlugin({
      templateContent: `
      <body></body>
      <script type="text/javascript">
      const urlSearchParams = new URLSearchParams(window.location.search);
      const queryParams = Object.fromEntries(urlSearchParams.entries());
      const widgetName = queryParams["widgetName"];
      if (widgetName == undefined) {document.body.innerHTML+="Widget ID not specified."}

      const s = document.createElement('script');
      s.type = "module";
      s.src = widgetName+"${SANDBOX_SUFFIX}.js";
      document.body.appendChild(s);
      </script>
    `,
      filename: 'index.html',
      inject: false,
    }),
    new ProvidePlugin({
      React: 'react',
      reactDOM: 'react-dom',
    }),
    new BannerPlugin({
      banner: (file) =>
        !file.chunk.name.includes(SANDBOX_SUFFIX) ? 'const IMPORT_META=import.meta;' : '',
      raw: true,
    }),
    new CopyPlugin({
      patterns: [
        { from: 'public', to: '' },
        { from: 'README.md', to: '' },
      ],
    }),
    isDevelopment ? new ReactRefreshWebpackPlugin() : null,
  ].filter(Boolean),
};

if (isProd) {
  config.optimization = {
    minimize: true,
    minimizer: [new ESBuildMinifyPlugin()],
  };
} else {
  config.devServer = {
    port: 8080,
    open: true,
    hot: true,
    compress: true,
    watchFiles: ['src/**/*'],
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'baggage, sentry-trace',
    },
  };
}

module.exports = config;
