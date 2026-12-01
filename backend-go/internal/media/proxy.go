package media

import (
	"io"
	"net/http"
)

// Proxy streams an upstream response without buffering the media body.
type Proxy struct{ Client *http.Client }

func (p Proxy) Serve(w http.ResponseWriter, r *http.Request, upstreamURL string, headers http.Header) error {
	_, err := p.ServeWithStatus(w, r, upstreamURL, headers)
	return err
}

func (p Proxy) ServeWithStatus(w http.ResponseWriter, r *http.Request, upstreamURL string, headers http.Header) (int, error) {
	method := http.MethodGet
	if r.Method == http.MethodHead {
		method = http.MethodHead
	}
	request, err := http.NewRequestWithContext(r.Context(), method, upstreamURL, nil)
	if err != nil {
		return 0, err
	}
	for name, values := range headers {
		for _, value := range values {
			request.Header.Add(name, value)
		}
	}
	if value := r.Header.Get("Range"); value != "" {
		request.Header.Set("Range", value)
	}
	response, err := p.Client.Do(request)
	if err != nil {
		return 0, err
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		w.WriteHeader(http.StatusNotFound)
		return response.StatusCode, nil
	}
	if response.StatusCode == http.StatusRequestedRangeNotSatisfiable {
		if value := response.Header.Get("Content-Range"); value != "" {
			w.Header().Set("Content-Range", value)
		}
		w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
		return response.StatusCode, nil
	}
	if response.StatusCode >= 400 {
		w.WriteHeader(http.StatusBadGateway)
		return response.StatusCode, nil
	}
	for _, name := range []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"} {
		if value := response.Header.Get(name); value != "" {
			w.Header().Set(name, value)
		}
	}
	if w.Header().Get("Content-Type") == "" {
		w.Header().Set("Content-Type", "application/octet-stream")
	}
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges")
	w.WriteHeader(response.StatusCode)
	if r.Method == http.MethodHead {
		return response.StatusCode, nil
	}
	_, err = io.Copy(w, response.Body)
	return response.StatusCode, err
}
