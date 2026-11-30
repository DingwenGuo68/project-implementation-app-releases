import React from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "./store.jsx";
import { App } from "./App.jsx";
import { CloudSyncProvider } from "./cloud-sync-context.jsx";
import "./styles.css";
import { startInterfaceTranslation } from "./i18n.mjs";
class Boundary extends React.Component {
  constructor(p) {
    super(p);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    return this.state.error ? (
      <div style={{ padding: 50, fontFamily: "sans-serif" }}>
        <h1>原型发生错误</h1>
        <p>{this.state.error.message}</p>
        <button
          onClick={() => {
            localStorage.removeItem("hik-project-B-prototype-v1");
            location.reload();
          }}
        >
          恢复演示数据并重新打开
        </button>
      </div>
    ) : (
      this.props.children
    );
  }
}
startInterfaceTranslation();
createRoot(document.getElementById("root")).render(
  <Boundary>
    <Provider>
      <CloudSyncProvider>
        <App />
      </CloudSyncProvider>
    </Provider>
  </Boundary>,
);
