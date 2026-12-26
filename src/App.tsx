import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, HashRouter, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { isTvDevice } from "@/lib/tv";
import Index from "./pages/Index.tsx";
import NotFound from "./pages/NotFound.tsx";
import AppLayout from "@/components/AppLayout";
import NativeBackButton from "@/components/NativeBackButton";
import TvScreens from "@/components/TvScreens";
import SearchPage from "./pages/SearchPage";
import WatchPage from "./pages/WatchPage";
import TvTitlePage from "./pages/TvTitlePage";
import { hasTvPlayer } from "@/lib/tvPlayer";
import BrowsePage from "./pages/BrowsePage";
import SettingsPage from "./pages/SettingsPage";
import MyListPage from "./pages/MyListPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      // On a TV, Back returns to the exact card a title was opened from, which
      // needs the page's rows still in hand after a whole film has played.
      ...(isTvDevice() ? { gcTime: Infinity } : {}),
    },
  },
});

/**
 * The native (Android TV) bundle is served off the local filesystem, where a
 * WebView reload on a deep path like /search has no server to fall back to
 * index.html. Hash routing survives that; the web build keeps clean URLs.
 */
const Router = import.meta.env.VITE_NATIVE ? HashRouter : BrowserRouter;

/**
 * On a TV a title opens as its own screen and plays in Android's player; the
 * website shows the player and the details together.
 */
const TitlePage = () => (isTvDevice() && hasTvPlayer() ? <TvTitlePage /> : <WatchPage />);

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <Router>
        <NativeBackButton />
        <TvScreens />
        <Routes>
          <Route path="/" element={<Index />} />
          <Route path="/search" element={<AppLayout><SearchPage /></AppLayout>} />
          <Route path="/watch/:type/:id" element={<AppLayout bleed><TitlePage /></AppLayout>} />
          <Route path="/list" element={<AppLayout><MyListPage /></AppLayout>} />
          <Route path="/browse/:category" element={<AppLayout><BrowsePage /></AppLayout>} />
          <Route path="/settings" element={<AppLayout><SettingsPage /></AppLayout>} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Router>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
