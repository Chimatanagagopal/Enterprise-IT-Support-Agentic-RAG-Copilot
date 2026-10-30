import time

from pinecone import Pinecone, ServerlessSpec
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_pinecone import PineconeVectorStore

from app.core.config import get_settings

settings = get_settings()

_embeddings = None
_vectorstore = None

EMBEDDING_DIMENSIONS = {
    "text-embedding-3-small": 1536,
    "text-embedding-3-large": 3072,
    "text-embedding-ada-002": 1536,
    "all-minilm-l6-v2": 384,
}


def get_embedding_dimension(model_name: str | None = None) -> int:
    name = (model_name or settings.embedding_model or "").strip()

    if not name:
        raise RuntimeError("Embedding model is not configured")

    normalized = name.lower()

    for model, dimension in EMBEDDING_DIMENSIONS.items():
        if model in normalized:
            return dimension

    raise ValueError(
        f"Unknown embedding model: {name}. "
        "Add its vector dimension to EMBEDDING_DIMENSIONS."
    )


def get_embeddings():
    """Load the local Hugging Face embedding model once."""
    global _embeddings

    if _embeddings is None:
        _embeddings = HuggingFaceEmbeddings(
            model_name=settings.embedding_model,
            model_kwargs={"device": "cpu"},
            encode_kwargs={"normalize_embeddings": True},
        )

    return _embeddings


def _get_index_names(pc) -> list[str]:
    """Support common Pinecone SDK list-index response formats."""
    result = pc.list_indexes()

    if hasattr(result, "names"):
        return list(result.names())

    names = []
    for item in result:
        if isinstance(item, dict):
            names.append(item["name"])
        else:
            names.append(item.name)

    return names


def _index_dimension(index_info):
    if isinstance(index_info, dict):
        return index_info.get("dimension")

    return getattr(index_info, "dimension", None)


def ensure_index():
    """Create the configured index if needed; never delete existing indexes."""
    if not settings.pinecone_api_key:
        raise RuntimeError("PINECONE_API_KEY is missing")

    desired_dimension = get_embedding_dimension()
    pc = Pinecone(api_key=settings.pinecone_api_key)
    index_names = _get_index_names(pc)

    if settings.pinecone_index_name in index_names:
        index_info = pc.describe_index(settings.pinecone_index_name)
        current_dimension = _index_dimension(index_info)

        if (
            current_dimension is not None
            and current_dimension != desired_dimension
        ):
            raise RuntimeError(
                f"Pinecone index '{settings.pinecone_index_name}' has "
                f"{current_dimension} dimensions, but the configured embedding "
                f"model requires {desired_dimension}. "
                "Choose a new PINECONE_INDEX_NAME. "
                "This code will not delete your existing index."
            )

        return pc.Index(settings.pinecone_index_name)

    pc.create_index(
        name=settings.pinecone_index_name,
        dimension=desired_dimension,
        metric="cosine",
        spec=ServerlessSpec(cloud="aws", region="us-east-1"),
    )

    while True:
        index_info = pc.describe_index(settings.pinecone_index_name)
        status = index_info.status

        if isinstance(status, dict):
            ready = status.get("ready", False)
        else:
            ready = getattr(status, "ready", False)

        if ready:
            break

        time.sleep(1)

    return pc.Index(settings.pinecone_index_name)


def get_vectorstore():
    global _vectorstore

    if _vectorstore is None:
        index = ensure_index()

        _vectorstore = PineconeVectorStore(
            index=index,
            embedding=get_embeddings(),
            namespace=settings.pinecone_namespace,
        )

    return _vectorstore


def get_retriever():
    return get_vectorstore().as_retriever(
        search_kwargs={"k": settings.top_k}
    )


def add_documents(chunks):
    """Embed documents locally and add their vectors to Pinecone."""
    return get_vectorstore().add_documents(chunks)
