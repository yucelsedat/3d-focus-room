import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Routes, Route } from 'react-router-dom'
import '@astryxdesign/core/reset.css'
import '@astryxdesign/core/astryx.css'
import './index.css'
import App from './App.jsx'
import { AgentChatModal } from './components/AgentChatModal'
import WorldSelect from './pages/WorldSelect.jsx'
import TimelineRoute from './pages/TimelineRoute.jsx'
import CanvasRoute from './pages/CanvasRoute.jsx'
import CityPage from './pages/city/CityPage.jsx'
import LibraryPage from './pages/library/LibraryPage.jsx'
import { EditNotebookPage, NewNotebookPage } from './pages/library/NotebookForm.jsx'
import NotebookScreen from './pages/library/NotebookScreen.jsx'
import BoardNoteScreen from './pages/library/BoardNoteScreen.jsx'
import BoardScreen from './pages/library/BoardScreen.jsx'
import CalendarScreen from './pages/library/CalendarScreen.jsx'
import FavoritesPage from './pages/library/FavoritesPage.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<CityPage />} />
        <Route path="/city" element={<Navigate to="/" replace />} />
        <Route path="/rooms" element={<WorldSelect />} />
        <Route path="/kitaplik" element={<LibraryPage />} />
        <Route path="/new-notebook" element={<NewNotebookPage />} />
        <Route path="/edit-notebook/:id" element={<EditNotebookPage />} />
        <Route path="/notebook" element={<NotebookScreen />} />
        <Route path="/favorites" element={<FavoritesPage />} />
        <Route path="/calendar" element={<CalendarScreen />} />
        <Route path="/pano" element={<BoardScreen />} />
        <Route path="/pano/:id" element={<BoardNoteScreen />} />
        <Route path="/worlds" element={<Navigate to="/rooms" replace />} />
        <Route path="/game" element={<App />} />
        <Route path="/timeline" element={<TimelineRoute />} />
        <Route path="/canvas" element={<CanvasRoute />} />
      </Routes>
      {/* Rotaların dışında: oda/City geçişinde Kodcu akışı ve küçük sohbet çubuğu kesilmesin. */}
      <AgentChatModal />
    </BrowserRouter>
  </StrictMode>,
)
